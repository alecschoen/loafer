// Shortcuts (LOAF-191): every command Loafer has a key for, rebindable --
// moved here from Chromium's page with its handler (LoaferShortcutsHandler),
// unchanged. Click a shortcut and press the new keys; Backspace removes it,
// Escape cancels.
//
// In groups (LOAF-405, the maintainer's pick B): a heading and a card per group, in
// the order the handler lists them, with a chip per group on top that
// jumps to it and stays lit for the group in view. Space 1 to 9 fold into
// one row that opens in place; its summary names a key that isn't the
// default even while folded. Searching opens the fold to what matches.
import {motionOn, reducedMotion} from '//resources/js/loafer_motion.js';

import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, el, heading, icon, note, row} from '../rows.js';

interface LoaferShortcut {
  id: number;
  name: string;
  group: string;
  defaultText: string;
  currentText: string;
  isDefault: boolean;
  disabled: boolean;
}

// The groups' names, by the handler's ids (kCommands).
const GROUP_NAMES: Record<string, string> = {
  loafer: 'Loafer',
  spaces: 'Spaces',
  tabs: 'Tabs',
  split: 'Split view',
  windows: 'Windows',
  page: 'The page',
  data: 'Your data',
  tools: 'Tools',
};

// Space 1 to 9, folded into one row.
const SPACE_KEY = /^Space ([1-9])$/;

// ui::EventFlags.
const EF_SHIFT_DOWN = 1 << 1;
const EF_CONTROL_DOWN = 1 << 2;
const EF_ALT_DOWN = 1 << 3;
const EF_COMMAND_DOWN = 1 << 4;

export function buildShortcuts(): HTMLElement {
  const page = el('div');
  const top = el('div', 'bar');
  top.append(note('Click a shortcut, then press the new keys. Backspace removes it, Escape cancels.'),
             button('Reset all', () => send('resetAllLoaferShortcuts'), 'shortcuts-reset-all'));
  const chips = el('div', 'sc-chips');
  chips.setAttribute('role', 'navigation');
  chips.setAttribute('aria-label', 'Shortcut groups');
  const list = el('div');
  list.id = 'shortcuts';
  page.append(top, chips, list);

  let recording = 0;
  // One row per command, kept: its listeners read |shortcuts| by id.
  let shortcuts: LoaferShortcut[] = [];
  const rows = new Map<number, HTMLElement>();
  // Each group's section and card, made as the list first names it.
  const groups = new Map<string, {section: HTMLElement, card: HTMLElement, chip: HTMLElement}>();
  let fold: {row: HTMLElement, rows: HTMLElement}|null = null;

  const groupOf = (id: string) => {
    let g = groups.get(id);
    if (!g) {
      const name = GROUP_NAMES[id] || id;
      const section = el('section', 'sc-group');
      section.dataset['group'] = id;
      const c = card();
      section.append(heading(name), c);
      list.appendChild(section);
      const chip = el('button', 'sc-chip', name);
      chip.dataset['group'] = id;
      chip.addEventListener('click', () => {
        // The group starts where the card before it ends: that edge goes
        // just behind the chips, however many rows they wrap to, so no
        // sliver of it shows below them (2026-10-29). The heading's
        // own top margin keeps it clear of the chips.
        section.style.scrollMarginTop = `${Math.ceil(chips.getBoundingClientRect().height) - 1}px`;
        section.scrollIntoView({block: 'start', behavior: motionOn() && !reducedMotion() ? 'smooth' : 'auto'});
        lightChip(id);
      });
      chips.appendChild(chip);
      g = {section, card: c, chip};
      groups.set(id, g);
    }
    return g;
  };
  const lightChip = (id: string) => {
    for (const [gid, g] of groups) {
      g.chip.classList.toggle('on', gid === id);
    }
  };
  // The fold's row and the nine inside it.
  const foldIn = (c: HTMLElement) => {
    if (!fold) {
      const r = row({label: 'Space 1 to 9', sub: ' ', keywords: 'keyboard shortcut key spaces',
                     onClick: () => setFold(!fold!.row.classList.contains('open')), id: 'shortcut-spaces'});
      r.classList.add('sc-fold');
      r.setAttribute('aria-expanded', 'false');
      const inner = el('div', 'sc-fold-rows closed');
      c.append(r, inner);
      fold = {row: r, rows: inner};
    }
    return fold.rows;
  };
  const setFold = (open: boolean) => {
    fold!.row.classList.toggle('open', open);
    fold!.row.setAttribute('aria-expanded', String(open));
    fold!.rows.classList.toggle('closed', !open);
  };
  // "Alt+1 … Alt+9", and each key that isn't its default.
  const foldSummary = () => {
    const spaces = shortcuts.filter(s => SPACE_KEY.test(s.name));
    if (!fold || !spaces.length) {
      return;
    }
    const first = spaces[0]!, last = spaces[spaces.length - 1]!;
    const parts = [`${first.defaultText || '—'} … ${last.defaultText || '—'}`];
    for (const s of spaces.filter(x => !x.isDefault)) {
      parts.push(s.disabled ? `${s.name} has no shortcut` : `${s.name} on ${s.currentText || '—'}`);
    }
    fold.row.querySelector('.row-sub')!.textContent = parts.join(', ');
    fold.row.dataset['search'] = ['space 1 to 9', ...spaces.map(s => `${s.name} ${s.currentText}`),
                                  'keyboard shortcut key'].join(' ').toLowerCase();
  };

  const draw = () => {
    for (const s of shortcuts) {
      let r = rows.get(s.id);
      if (!r) {
        const chord = el('button', 'chord');
        chord.dataset['id'] = String(s.id);
        chord.title = 'Click to change';
        chord.addEventListener('click', e => {
          e.stopPropagation();
          recording = s.id;
          draw();
        });
        chord.addEventListener('blur', () => {
          if (recording === s.id) {
            recording = 0;
            draw();
          }
        });
        chord.addEventListener('keydown', e => onKey(e, s.id));
        const reset = el('button', 'icon-btn');
        reset.title = 'Reset to default';
        reset.appendChild(icon('reset'));
        reset.addEventListener('click', e => {
          e.stopPropagation();
          send('resetLoaferShortcut', [s.id]);
        });
        const controls = el('div', 'controls');
        controls.append(chord, reset);
        r = row({label: s.name, sub: '', keywords: 'keyboard shortcut key', control: controls,
                 id: `shortcut-${s.id}`});
        rows.set(s.id, r);
        const c = groupOf(s.group).card;
        (SPACE_KEY.test(s.name) ? foldIn(c) : c).appendChild(r);
      }
      const chord = r.querySelector<HTMLElement>('.chord')!;
      chord.textContent = recording === s.id ? 'Press keys…' :
          s.disabled ? 'No shortcut' : (s.currentText || '—');
      chord.classList.toggle('disabled', s.disabled);
      chord.classList.toggle('recording', recording === s.id);
      r.querySelector<HTMLElement>('.icon-btn')!.hidden = s.isDefault;
      const sub = r.querySelector<HTMLElement>('.row-sub') ||
          r.querySelector('.row-text')!.appendChild(el('div', 'row-sub'));
      sub.textContent = s.isDefault ? '' : `Default: ${s.defaultText || '—'}`;
      sub.hidden = s.isDefault;
      r.dataset['search'] = `${s.name} ${s.currentText} keyboard shortcut key`.toLowerCase();
    }
    foldSummary();
    if (!chips.querySelector('.sc-chip.on')) {
      lightChip(groups.keys().next().value ?? '');
    }
  };

  // The chip of the group in view: the last whose heading has reached the
  // top of the scrolling page, under the chips.
  document.getElementById('scroll')?.addEventListener('scroll', e => {
    if (page.closest('[hidden]') || document.body.classList.contains('searching')) {
      return;
    }
    const line = chips.getBoundingClientRect().bottom + 8;
    let at = '';
    for (const [id, g] of groups) {
      if (g.section.getBoundingClientRect().top <= line || !at) {
        at = id;
      }
    }
    // At the very end, the last group, however short.
    const s = e.target as HTMLElement;
    if (s.scrollTop + s.clientHeight >= s.scrollHeight - 2) {
      at = [...groups.keys()].pop() ?? at;
    }
    lightChip(at);
  }, {passive: true});

  // While a chord is recording, the next key press with a key that isn't a
  // modifier becomes the binding. Escape cancels; Backspace or Delete
  // removes the shortcut.
  const onKey = (e: KeyboardEvent, id: number) => {
    if (recording !== id) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      recording = 0;
      draw();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      send('disableLoaferShortcut', [id]);
      recording = 0;
      draw();
      return;
    }
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
      return;  // wait for the key itself
    }
    let mods = 0;
    if (e.ctrlKey) mods |= EF_CONTROL_DOWN;
    if (e.shiftKey) mods |= EF_SHIFT_DOWN;
    if (e.altKey) mods |= EF_ALT_DOWN;
    if (e.metaKey) mods |= EF_COMMAND_DOWN;
    if (!mods && !/^F\d{1,2}$/.test(e.key)) {
      return;  // a browser shortcut needs a modifier, except function keys
    }
    // DOM keyCode matches ui::KeyboardCode (Windows virtual-key values) for
    // letters, digits, function keys and navigation keys.
    send('setLoaferShortcut', [id, e.keyCode, mods]);
    recording = 0;
    draw();
  };

  addWebUiListener('loafer-shortcuts-changed', (l: LoaferShortcut[]) => {
    shortcuts = l;
    draw();
  });
  sendWithPromise<LoaferShortcut[]>('getLoaferShortcuts').then(l => {
    shortcuts = l;
    draw();
  });
  return page;
}
