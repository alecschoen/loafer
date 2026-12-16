// Search (LOAF-192, LOAF-272 part B): the command bar's search engine, and
// the site searches typed by their letters -- two lists, through Chromium's
// own handler (SearchEnginesHandler), as Chromium's page reaches it. And the
// search engine's suggestions as you type (LOAF-16): off unless switched on,
// as what's typed then goes to the engine before Enter.
//
// Chromium keeps one list. Loafer's seeded site searches (Wikipedia, Amazon,
// GitHub, ...) can technically be a default, so they all sat among the
// engines to choose from (Alec, 2026-10-16: "it muddies the whole thing").
// Here a search engine is a general web search -- one Chromium ships
// (prepopulated), one of the common ones by its host, or whatever is the
// default now -- and everything else is a site search.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, el, heading, iconButton, note, radios, row, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

interface Engine {
  // Opaque since M157: "db:<TemplateURLID>" (LOAF-432).
  id: string;
  name: string;
  displayName: string;
  keyword: string;
  url: string;
  urlLocked: boolean;
  default: boolean;
  canBeDefault: boolean;
  canBeEdited: boolean;
  canBeRemoved: boolean;
  canBeActivated: boolean;
  canBeDeactivated: boolean;
  isManaged: boolean;
  isPrepopulated: boolean;
  isStarterPack: boolean;
}

interface EngineLists {
  defaults: Engine[];
  actives: Engine[];
  others: Engine[];
  extensions: Engine[];
}

// search_engines::ChoiceMadeLocation::kSearchSettings.
const CHOICE_MADE_IN_SETTINGS = 1;
// No id: an engine still to be added. M157's handler CHECKs for null here,
// and a number stopped the whole browser (LOAF-432).
const NEW_ENGINE = null;

// General web search engines, by their host: the quick start offers these,
// and a profile may have them without Chromium having shipped them.
const WEB_SEARCH = /(^|\.)(duckduckgo\.com|google\.[a-z.]+|bing\.com|search\.brave\.com|startpage\.com|ecosia\.org|kagi\.com|qwant\.com|mojeek\.com|search\.yahoo\.com|yandex\.[a-z]+|baidu\.com|you\.com|presearch\.com|swisscows\.com|metager\.org|perplexity\.ai)$/;

function hostOf(url: string): string {
  try {
    return new URL(url.replace(/%s/g, 'x')).hostname;
  } catch {
    return '';
  }
}

export function isWebSearch(e: Engine): boolean {
  return e.default || e.isPrepopulated || WEB_SEARCH.test(hostOf(e.url));
}

// Add or edit one: its name, its letters, and its address with %s where the
// words go -- each checked by Chromium as it's typed (a taken shortcut, an
// address that can't search). |kind| only words the dialog; |makeDefault|
// offers "Use it to search the web" for a new search engine.
function editDialog(o: {engine: Engine|null, kind: 'engine'|'site'}): Promise<{keyword: string, makeDefault: boolean}|null> {
  return new Promise(resolve => {
    const adding = !o.engine;
    const what = o.kind === 'engine' ? 'search engine' : 'site search';
    send('searchEngineEditStarted', [o.engine ? o.engine.id : NEW_ENGINE]);
    const shade = el('div', 'dialog-shade');
    shade.id = 'se-dialog';
    const box = el('div', 'dialog dialog-wide');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = adding ? `Add a ${what}` : `Edit ${o.engine!.displayName || o.engine!.name}`;
    box.setAttribute('aria-label', title);
    const field = (id: string, label: string, value: string, placeholder: string, hint: string) => {
      const wrap = el('label', 'se-field');
      const input = el('input', 'field');
      input.id = id;
      input.value = value;
      input.placeholder = placeholder;
      const sub = el('span', 'se-hint', hint);
      wrap.append(el('span', 'se-label', label), input, sub);
      return {wrap, input, sub, hint};
    };
    const name = field('se-name', 'Name', o.engine?.name || '', o.kind === 'engine' ? 'My search' : 'Arch Wiki', '');
    const keyword = field('se-keyword', 'Letters to type', o.engine?.keyword || '', o.kind === 'engine' ? 'ms' : 'aw',
                          'Type these in the command bar, then Tab or a space, to search with it.');
    const url = field('se-url', 'Search address', o.engine?.url || '',
                      'https://example.com/search?q=%s', 'The address of a search, with %s where your words go.');
    url.input.disabled = !!o.engine?.urlLocked;
    const fields: Array<[string, typeof name]> = [['searchEngine', name], ['keyword', keyword], ['queryUrl', url]];
    let makeDefault: HTMLInputElement|null = null;
    const extra = el('div');
    if (adding && o.kind === 'engine') {
      const item = el('label', 'dialog-item');
      makeDefault = el('input');
      makeDefault.type = 'checkbox';
      makeDefault.id = 'se-make-default';
      makeDefault.checked = true;
      item.append(makeDefault, el('span', '', 'Use it to search the web from the command bar'));
      extra.append(item);
    }
    const cancel = button('Cancel', () => done(null), 'se-cancel');
    const save = button(adding ? 'Add' : 'Save', () => commit(), 'se-save');
    save.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(cancel, save);
    box.append(el('h3', 'dialog-title', title), name.wrap, keyword.wrap, url.wrap, extra, bar);
    shade.append(box);

    const valid = new Map<string, boolean>();
    const check = async () => {
      for (const [f, x] of fields) {
        const ok = x.input.disabled ||
            await sendWithPromise<boolean>('validateSearchEngineInput', f, x.input.value.trim());
        valid.set(f, ok);
        const empty = !x.input.value.trim();
        x.wrap.classList.toggle('invalid', !ok && !empty);
        x.sub.textContent = ok || empty ? x.hint :
            f === 'keyword' ? 'Those letters are taken, or can\'t be used.' :
            f === 'queryUrl' ? 'Not a search address: it needs %s where the words go.' : 'A name, please.';
      }
      save.disabled = [...valid.values()].some(v => !v);
    };
    for (const [, x] of fields) {
      x.input.addEventListener('input', () => void check());
    }
    const done = (result: {keyword: string, makeDefault: boolean}|null) => {
      if (!result) {
        send('searchEngineEditCancelled');
      }
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve(result);
    };
    const commit = async () => {
      await check();
      if (save.disabled) {
        return;
      }
      send('searchEngineEditCompleted', [name.input.value.trim(), keyword.input.value.trim(),
                                         url.input.value.trim(), '']);
      done({keyword: keyword.input.value.trim(), makeDefault: !!makeDefault?.checked});
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void commit();
      }
    };
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done(null);
      }
    });
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    void check();
    (adding ? name.input : keyword.input).focus();
  });
}

export function buildSearch(): HTMLElement {
  const page = el('div');
  let lists: EngineLists = {defaults: [], actives: [], others: [], extensions: []};
  let pendingDefault = '';

  // --- the search engine ----------------------------------------------------------
  const list = card();
  list.id = 'search-engines';
  const managed = note('Your administrator chose the search engine.');
  managed.hidden = true;
  const addEngine = button('Add a search engine', async () => {
    const r = await editDialog({engine: null, kind: 'engine'});
    if (r?.makeDefault) {
      pendingDefault = r.keyword;
    }
  }, 'search-add-engine');
  page.append(heading('Search engine'),
              note('What the command bar searches when what you type isn\'t an address.'),
              list, managed, card(row({label: 'Your own', sub: 'A search engine Loafer doesn\'t list.',
                                       control: addEngine, keywords: 'add search engine custom'})));

  const {row: suggestRow, toggle: suggest} = toggleRow(
      {id: 'search-suggest', label: 'Show suggestions as you type',
       sub: 'Your search engine suggests searches in the command bar. What you type is sent to it as you type, before you press Enter.',
       keywords: 'search suggestions autocomplete predictions command bar'},
      on => setPref('search.suggest_enabled', on));
  page.append(card(suggestRow));
  watchPref('search.suggest_enabled', pref => {
    suggest.set(Boolean(pref.value));
    suggest.el.disabled = isLocked(pref);
  });

  // --- site searches ------------------------------------------------------------------
  const sites = card();
  sites.id = 'search-sites';
  const addSite = button('Add a site search', () => void editDialog({engine: null, kind: 'site'}), 'search-add-site');
  page.append(heading('Site searches'),
              note('Search one site from the command bar: type its letters, then Tab or a space, then what to find.'),
              sites, card(row({label: 'Your own', sub: 'Any site with a search, with letters of your choosing.',
                               control: addSite, keywords: 'add site search keyword shortcut letters'})));
  const fromExtensions = card();
  fromExtensions.id = 'search-extensions';
  const extHead = heading('Added by extensions');
  page.append(extHead, fromExtensions);

  const controlsFor = (e: Engine, kind: 'engine'|'site') => {
    const c = el('div', 'controls');
    if (kind === 'site' && (e.canBeActivated || e.canBeDeactivated)) {
      const on = !e.canBeActivated;
      const t = el('button', on ? 'toggle on' : 'toggle');
      t.setAttribute('role', 'switch');
      t.setAttribute('aria-checked', String(on));
      t.setAttribute('aria-label', `${e.displayName || e.name} on`);
      t.classList.add('site-search-toggle');
      t.append(el('span', 'knob'));
      t.addEventListener('click', ev => {
        ev.stopPropagation();
        send('setIsActiveSearchEngine', [e.id, !on]);
      });
      c.append(t);
    }
    if (e.canBeEdited) {
      c.append(iconButton('edit', `Edit ${e.displayName || e.name}`, () => void editDialog({engine: e, kind}), 'search-edit'));
    }
    if (e.canBeRemoved) {
      c.append(iconButton('x', `Remove ${e.displayName || e.name}`, () => send('removeSearchEngine', [e.id]), 'search-remove'));
    }
    return c;
  };

  const draw = () => {
    const all = [...lists.defaults, ...lists.actives, ...lists.others];
    const seen = new Set<string>();
    const unique = all.filter(e => !seen.has(e.id) && seen.add(e.id) && !e.isStarterPack);
    // A search engine just added to be the default: made it, once it's here.
    if (pendingDefault) {
      const added = unique.find(e => e.keyword === pendingDefault);
      if (added && !added.default) {
        pendingDefault = '';
        send('setDefaultSearchEngine', [added.id, CHOICE_MADE_IN_SETTINGS, null]);
        return;
      }
    }
    const engines = unique.filter(e => isWebSearch(e) && (e.canBeDefault || e.default));
    const current = engines.find(e => e.default);
    const choice = radios<string>('search-engine', engines.map(e => ({
      value: e.id, label: e.displayName || e.name, sub: e.keyword,
    })), id => send('setDefaultSearchEngine', [id, CHOICE_MADE_IN_SETTINGS, null]));
    choice.rows.forEach((r, i) => {
      const e = engines[i]!;
      r.dataset['search'] += ' search engine default command bar google duckduckgo';
      r.dataset['keyword'] = e.keyword;
      if (!e.default && (e.canBeEdited || e.canBeRemoved)) {
        r.append(controlsFor(e, 'engine'));
      }
    });
    list.replaceChildren(...choice.rows);
    if (current) {
      choice.set(current.id);
    }
    const locked = !!current?.isManaged;
    managed.hidden = !locked;
    list.classList.toggle('locked', locked);

    const siteList = unique.filter(e => !isWebSearch(e))
                           .sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));
    sites.replaceChildren(...siteList.map(e => {
      const r = row({label: e.displayName || e.name, sub: `${e.keyword} · ${hostOf(e.url)}`,
                     control: controlsFor(e, 'site'), keywords: 'site search keyword shortcut'});
      r.classList.add('site-search');
      r.classList.toggle('off', e.canBeActivated);
      r.dataset['keyword'] = e.keyword;
      return r;
    }));
    if (!siteList.length) {
      sites.append(note('None yet.'));
    }
    fromExtensions.replaceChildren(...lists.extensions.map(e => row({label: e.displayName || e.name, sub: e.keyword})));
    extHead.hidden = fromExtensions.hidden = !lists.extensions.length;
  };
  const take = (l: EngineLists) => {
    lists = {defaults: l.defaults || [], actives: l.actives || [], others: l.others || [],
             extensions: l.extensions || []};
    draw();
  };
  addWebUiListener('search-engines-changed', take);
  sendWithPromise<EngineLists>('getSearchEnginesList').then(take);
  return page;
}
