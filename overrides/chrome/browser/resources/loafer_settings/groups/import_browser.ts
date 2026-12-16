// Import from another browser (LOAF-272 part D): the browser profiles
// found on this computer -- Firefox, Chromium and the like -- or a
// bookmarks file, and what to bring from it, through Chromium's own
// ImportDataHandler, as its page reaches it. Imported bookmarks land in
// Chromium's bookmarks, where the command bar finds them.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, el} from '../rows.js';

interface BrowserProfile {
  name: string;
  index: number;
  profileName: string;
  history: boolean;
  favorites: boolean;
  passwords: boolean;
  search: boolean;
  autofillFormData: boolean;
}

// What can be brought, by the profile's flag and the pref the handler reads.
const KINDS: Array<[keyof BrowserProfile, string, string]> = [
  ['favorites', 'import_dialog_bookmarks', 'Bookmarks'],
  ['history', 'import_dialog_history', 'History'],
  ['passwords', 'import_dialog_saved_passwords', 'Saved passwords'],
  ['search', 'import_dialog_search_engine', 'Search engines'],
  ['autofillFormData', 'import_dialog_autofill_form_data', 'Autofill form data'],
];
const FILE = -1;

// The handler's word on the import under way: "inProgress", "succeeded",
// "failed".
addWebUiListener('import-data-status-changed', (status: string) => {
  const line = document.getElementById('import-status');
  if (!line) {
    return;
  }
  line.hidden = false;
  line.dataset['status'] = status;
  line.textContent = status === 'inProgress' ? 'Importing…' :
      status === 'succeeded' ? 'Imported.' : 'The import didn\'t work.';
  const go = document.getElementById('import-go') as HTMLButtonElement|null;
  if (go && status !== 'inProgress') {
    go.disabled = false;
    go.textContent = 'Done';
    go.dataset['done'] = '1';
    document.getElementById('import-cancel')?.setAttribute('hidden', '');
  }
});

export async function openImportDialog() {
  const shade = el('div', 'dialog-shade');
  shade.id = 'import-dialog';
  const box = el('div', 'dialog dialog-wide');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Import from another browser');

  const source = el('select', 'select');
  source.id = 'import-source';
  source.setAttribute('aria-label', 'From');
  const sourceRow = el('div', 'cbd-period');
  sourceRow.append(el('span', '', 'From'), source);
  const list = el('div', 'dialog-list');
  list.id = 'import-kinds';
  const hint = el('p', 'dialog-body');
  hint.id = 'import-hint';
  const status = el('p', 'dialog-body cbd-status');
  status.id = 'import-status';
  status.hidden = true;
  const cancel = button('Cancel', () => done(), 'import-cancel');
  const go = button('Import', () => (go.dataset['done'] ? done() : run()), 'import-go');
  go.classList.add('primary');
  const bar = el('div', 'dialog-buttons');
  bar.append(cancel, go);
  box.append(el('h3', 'dialog-title', 'Import from another browser'), sourceRow, list, hint, status, bar);
  shade.append(box);

  let profiles: BrowserProfile[] = [];
  const boxes = new Map<string, HTMLInputElement>();
  const draw = () => {
    const index = Number(source.value);
    boxes.clear();
    list.replaceChildren();
    list.hidden = index === FILE;
    hint.textContent = index === FILE ? 'An HTML file of bookmarks another browser exported. You pick it next.' : '';
    hint.hidden = index !== FILE;
    const p = profiles.find(x => x.index === index);
    for (const [flag, pref, label] of KINDS) {
      if (!p || !p[flag]) {
        continue;
      }
      const item = el('label', 'dialog-item');
      item.dataset['kind'] = pref;
      const check = el('input');
      check.type = 'checkbox';
      check.checked = flag !== 'passwords';  // passwords only when asked for
      check.addEventListener('change', update);
      boxes.set(pref, check);
      item.append(check, el('span', '', label));
      list.append(item);
    }
    update();
  };
  const update = () => {
    go.disabled = Number(source.value) !== FILE && ![...boxes.values()].some(b => b.checked);
  };
  const run = () => {
    const index = Number(source.value);
    go.disabled = cancel.disabled = source.disabled = true;
    if (index === FILE) {
      send('importFromBookmarksFile');
      return;
    }
    const types: Record<string, boolean> = {};
    for (const [, pref] of KINDS) {
      types[pref] = !!boxes.get(pref)?.checked;
    }
    send('importData', [index, types]);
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
  source.addEventListener('change', draw);
  document.addEventListener('keydown', onKey, true);
  (document.getElementById('win') || document.body).append(shade);

  profiles = await sendWithPromise<BrowserProfile[]>('initializeImportDialog');
  // The handler lists a "bookmarks file" entry of its own when nothing has
  // any service; Loafer's own option stands for it.
  for (const p of profiles.filter(x => x.favorites || x.history || x.passwords || x.search || x.autofillFormData)) {
    const o = el('option', '', p.profileName ? `${p.name} -- ${p.profileName}` : p.name);
    o.value = String(p.index);
    source.append(o);
  }
  const file = el('option', '', 'A bookmarks file (HTML)');
  file.value = String(FILE);
  source.append(file);
  draw();
  go.focus();
}
