// Languages (LOAF-270): the languages sites are asked for, in order, spell
// check and its dictionaries, and the words added to it -- through
// chrome.languageSettingsPrivate and Chromium's prefs, as Chromium's page
// does. Translate is left out (a Google service ungoogled turns off), and so
// is the interface language: on Linux Chromium takes it from the system.
//
// Dictionaries are Arch's Firefox's way (LOAF-270): American English comes
// with Loafer, every other language from the system's hunspell-* packages,
// converted when its spell check is turned on
// (spellchecker/loafer_system_dictionaries.cc).
import {isWindows} from 'chrome://resources/js/platform.js';

import {button, card, el, heading, icon, note, row, toggleRow} from '../rows.js';
import type {Toggle} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

type Language = chrome.languageSettingsPrivate.Language;
type Status = chrome.languageSettingsPrivate.SpellcheckDictionaryStatus;
const lsp = chrome.languageSettingsPrivate;

function iconButton(name: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'icon-btn');
  b.setAttribute('aria-label', label);
  b.title = label;
  b.appendChild(icon(name));
  b.addEventListener('click', e => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

// "Add languages": the ones not on the list yet, searched by either name,
// several picked at once.
function addLanguagesDialog(all: Language[], accepted: string[]): Promise<string[]> {
  return new Promise(resolve => {
    const shade = el('div', 'dialog-shade');
    shade.id = 'languages-dialog';
    const box = el('div', 'dialog dialog-wide');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Add languages');
    const search = el('input', 'field dialog-search');
    search.id = 'languages-dialog-search';
    search.placeholder = 'Search languages';
    search.setAttribute('aria-label', 'Search languages');
    const list = el('div', 'dialog-list');
    list.id = 'languages-dialog-list';
    const picked = new Set<string>();
    const offered = all.filter(l => !accepted.includes(l.code) && !l.isProhibitedLanguage)
                       .sort((a, b) => a.displayName.localeCompare(b.displayName));
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      list.replaceChildren(...offered
          .filter(l => !q || l.displayName.toLowerCase().includes(q) ||
                       l.nativeDisplayName.toLowerCase().includes(q) || l.code.toLowerCase() === q)
          .map(l => {
            const item = el('label', 'dialog-item');
            item.dataset['code'] = l.code;
            const box = el('input');
            box.type = 'checkbox';
            box.checked = picked.has(l.code);
            box.addEventListener('change', () => {
              box.checked ? picked.add(l.code) : picked.delete(l.code);
              ok.disabled = !picked.size;
            });
            const text = el('span', '', l.displayName);
            item.append(box, text);
            if (l.nativeDisplayName && l.nativeDisplayName !== l.displayName) {
              item.append(el('span', 'dialog-item-sub', l.nativeDisplayName));
            }
            return item;
          }));
    };
    const done = (codes: string[]) => {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve(codes);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done([]);
      }
    };
    const cancel = button('Cancel', () => done([]), 'languages-dialog-cancel');
    const ok = button('Add', () => done([...picked]), 'languages-dialog-add');
    ok.classList.add('primary');
    ok.disabled = true;
    const bar = el('div', 'dialog-buttons');
    bar.append(cancel, ok);
    box.append(el('h3', 'dialog-title', 'Add languages'), search, list, bar);
    shade.append(box);
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done([]);
      }
    });
    search.addEventListener('input', draw);
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    draw();
    search.focus();
  });
}

export function buildLanguages(): HTMLElement {
  const page = el('div');
  let all: Language[] = [];
  const byCode = new Map<string, Language>();
  let accepted: string[] = [];
  let dictionaries: string[] = [];
  let statuses = new Map<string, Status>();
  let spellOn = false;

  // --- the languages sites are asked for -------------------------------------
  const list = card();
  list.id = 'languages-list';
  const add = button('Add languages…', async () => {
    for (const code of await addLanguagesDialog(all, accepted)) {
      lsp.enableLanguage(code);
    }
  }, 'languages-add');
  const addRow = row({label: 'Add a language', control: add, id: 'languages-add-row',
                      keywords: 'language add accept languages sites'});
  page.append(heading('Languages for sites'),
              note('Sites that offer more than one language show the first of these they have.'),
              list, card(addRow),
              note('Loafer\'s own menus and windows use your system\'s language.'));

  // --- spell check -------------------------------------------------------------
  const {row: spellRow, toggle: spell} = toggleRow(
      {id: 'spellcheck', label: 'Check spelling as you type',
       sub: 'In text fields on pages, in the languages turned on below.',
       keywords: 'spell check spelling typos dictionary'},
      on => setPref('browser.enable_spellchecking', on));
  const spellList = card();
  spellList.id = 'spellcheck-languages';
  // Windows checks spelling with its own dictionaries; Loafer's come from
  // the system's Hunspell packages on Linux alone (LOAF-477).
  const spellNote = note(isWindows ?
      'Windows checks spelling with its own dictionaries. For another language, add it above, add it in Windows\' Settings > Time & language > Language & region too, and turn it on here.' :
      'American English comes with Loafer. For another language, add it above, install its dictionary from your system\'s packages -- on Arch, a hunspell package such as hunspell-nl or hunspell-de -- and turn it on here.');
  page.append(heading('Spell check'), card(spellRow), spellList, spellNote);

  // --- the words added to it -----------------------------------------------------
  const words = card();
  words.id = 'spellcheck-words';
  const wordInput = el('input', 'field');
  wordInput.id = 'spellcheck-word-input';
  wordInput.placeholder = 'A word';
  wordInput.setAttribute('aria-label', 'A word to add');
  // Chromium drops a word it won't take without a word said
  // (SpellcheckCustomDictionary::IsValidWord: at most 99 bytes); a word
  // already there changes nothing. Both are said here, the word left in the
  // field (LOAF-289).
  const wordHint = el('p', 'note');
  wordHint.id = 'spellcheck-word-hint';
  wordHint.hidden = true;
  const addWord = () => {
    const w = wordInput.value.trim();
    const why = !w ? '' : current.includes(w) ? 'Already in your words.' :
        new TextEncoder().encode(w).length > 99 ? 'Too long: a word can be at most 99 bytes.' : '';
    wordHint.textContent = why;
    wordHint.hidden = !why;
    if (w && !why) {
      lsp.addSpellcheckWord(w);
      wordInput.value = '';
    }
  };
  wordInput.addEventListener('input', () => {
    wordHint.hidden = true;
  });
  wordInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      addWord();
    }
  });
  const wordBar = el('div', 'bar add-site');
  wordBar.append(wordInput, button('Add', addWord, 'spellcheck-word-add'));
  page.append(heading('Your words'), note('Words spell check accepts as they are: names, terms of your own.'),
              words, wordBar, wordHint);

  const drawLanguages = () => {
    list.replaceChildren(...accepted.map((code, i) => {
      const l = byCode.get(code);
      const name = l?.displayName || code;
      const controls = el('div', 'controls');
      const up = iconButton('up', `Move ${name} up`, () => lsp.moveLanguage(code, 'UP' as chrome.languageSettingsPrivate.MoveType));
      const down = iconButton('down', `Move ${name} down`, () => lsp.moveLanguage(code, 'DOWN' as chrome.languageSettingsPrivate.MoveType));
      const remove = iconButton('x', `Remove ${name}`, () => lsp.disableLanguage(code));
      up.disabled = i === 0;
      down.disabled = i === accepted.length - 1;
      remove.disabled = accepted.length === 1;
      up.classList.add('language-up');
      down.classList.add('language-down');
      remove.classList.add('language-remove');
      controls.append(up, down, remove);
      const r = row({label: name, control: controls,
                     sub: l && l.nativeDisplayName !== l.displayName ? l.nativeDisplayName : '',
                     keywords: 'language accept'});
      r.classList.add('language');
      r.dataset['code'] = code;
      return r;
    }));
  };
  const spellToggles = new Map<string, Toggle>();
  const drawSpell = () => {
    spellToggles.clear();
    const offered = accepted.filter(code => byCode.get(code)?.supportsSpellcheck);
    spellList.replaceChildren(...offered.map(code => {
      const l = byCode.get(code)!;
      const on = dictionaries.includes(code);
      const status = statuses.get(code);
      const sub = !on ? '' : status?.isReady ? 'Dictionary ready.' :
          'No dictionary yet: install it from your system\'s packages, then restart Loafer.';
      const {row: r, toggle: t} = toggleRow(
          {id: `spell-${code}`, label: l.displayName, sub, keywords: 'spell check dictionary language'},
          want => setPref('spellcheck.dictionaries',
                          want ? [...dictionaries.filter(d => d !== code), code] : dictionaries.filter(d => d !== code)));
      t.set(on);
      r.classList.add('spell-language');
      r.dataset['code'] = code;
      r.dataset['ready'] = String(!!status?.isReady);
      spellToggles.set(code, t);
      return r;
    }));
    spellList.hidden = !spellOn || !offered.length;
    spellNote.hidden = !spellOn;
  };

  lsp.getLanguageList().then(languages => {
    all = languages;
    for (const l of languages) {
      byCode.set(l.code, l);
    }
    watchPref('intl.accept_languages', p => {
      accepted = String(p.value || '').split(',').map(s => s.trim()).filter(Boolean);
      drawLanguages();
      drawSpell();
    });
  });
  watchPref('browser.enable_spellchecking', p => {
    spellOn = Boolean(p.value);
    spell.set(spellOn);
    spell.el.disabled = isLocked(p);
    drawSpell();
  });
  watchPref('spellcheck.dictionaries', p => {
    dictionaries = (p.value as string[]) || [];
    drawSpell();
  });
  const takeStatuses = (s: Status[]) => {
    statuses = new Map(s.map(x => [x.languageCode, x]));
    drawSpell();
  };
  lsp.getSpellcheckDictionaryStatuses().then(takeStatuses);
  lsp.onSpellcheckDictionariesChanged.addListener(takeStatuses);

  const drawWords = (list: string[]) => {
    words.replaceChildren(...list.sort((a, b) => a.localeCompare(b)).map(w => {
      const r = row({label: w, control: button('Remove', () => lsp.removeSpellcheckWord(w))});
      r.classList.add('spell-word');
      r.dataset['word'] = w;
      return r;
    }));
    if (!list.length) {
      const empty = note('None yet. Right-click a word marked wrong on a page and choose Add to dictionary, or add one here.');
      empty.id = 'spellcheck-words-none';
      words.append(empty);
    }
  };
  let current: string[] = [];
  lsp.getSpellcheckWords().then(w => {
    current = w;
    drawWords([...current]);
  });
  lsp.onCustomDictionaryChanged.addListener((added: string[], removed: string[]) => {
    current = [...current.filter(w => !removed.includes(w)), ...added.filter(w => !current.includes(w))];
    drawWords([...current]);
  });
  return page;
}
