// The pieces every group is made of: a group's page, its cards, and a card's
// rows, each row searchable by its label, its description and its keywords.
// A group is a module that builds its page from these (settings.ts lists
// them); a group moved over from Chromium's page later is one more module.

import {lucideIcon} from './lucide_icons.js';

// Line icons, Lucide's (lucide_icons.ts, generated -- CONTRIBUTING.md,
// "Icons are Lucide's, first"), stroked in the text colour (the sidebar's
// style). A group's or row's name for its icon, and the Lucide icon it is
// (LOAF-294).
const ICON_NAMES: Record<string, string> = {
  look: 'palette',
  search: 'search',
  privacy: 'shield',
  performance: 'gauge',  // LOAF-233
  downloads: 'arrow-down-to-line',
  shortcuts: 'keyboard',
  startup: 'power',
  extensions: 'puzzle',
  about: 'info',
  data: 'database',  // Your data, LOAF-157
  external: 'external-link',
  chevron: 'chevron-right',
  up: 'chevron-up',
  sites: 'globe',  // Site settings, LOAF-271
  down: 'chevron-down',
  languages: 'languages',  // LOAF-270
  reset: 'rotate-ccw',
  back: 'chevron-left',
  x: 'x',
  autofill: 'text-cursor-input',
  edit: 'pencil',
  profiles: 'users',  // LOAF-301
  'arrow-left': 'arrow-left',  // Making a theme, LOAF-592
  plus: 'plus',
  file: 'file',
  warning: 'triangle-alert',
};

export function icon(name: string): SVGSVGElement {
  return lucideIcon(ICON_NAMES[name] ?? '');
}

// The Lucide icon a group's name stands for, for the command bar (LOAF-315).
export function lucideName(name: string): string {
  return ICON_NAMES[name] ?? '';
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) {
    e.className = cls;
  }
  if (text) {
    e.textContent = text;
  }
  return e;
}

export interface RowOptions {
  label: string;
  sub?: string;
  keywords?: string;  // more words it is found by
  control?: HTMLElement;
  // A row that goes somewhere: the whole row is a button.
  onClick?: () => void;
  id?: string;
  // A switch the command bar's @settings doesn't flip in place (LOAF-315):
  // one that asks first, needs a relaunch, or isn't a setting at all.
  noBarFlip?: boolean;
}

export function row(o: RowOptions): HTMLElement {
  const r = el(o.onClick ? 'button' : 'div', 'row');
  if (o.id) {
    r.id = o.id;
  }
  const text = el('div', 'row-text');
  text.appendChild(el('div', 'row-label', o.label));
  if (o.sub) {
    text.appendChild(el('div', 'row-sub', o.sub));
  }
  r.appendChild(text);
  if (o.control) {
    r.appendChild(o.control);
  }
  if (o.onClick) {
    r.classList.add('link');
    r.appendChild(icon('chevron'));
    r.addEventListener('click', o.onClick);
  }
  r.dataset['search'] = [o.label, o.sub || '', o.keywords || ''].join(' ').toLowerCase();
  if (o.noBarFlip) {
    r.dataset['noBarFlip'] = '1';
  }
  return r;
}

// A small round button with an icon, labelled for screen readers and on
// hover: a row's edit and remove. Its click stays its own, not the row's.
export function iconButton(name: string, label: string, onClick: () => void, cls: string): HTMLButtonElement {
  const b = el('button', `icon-btn ${cls}`);
  b.setAttribute('aria-label', label);
  b.title = label;
  b.appendChild(icon(name));
  b.addEventListener('click', e => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function card(...rows: HTMLElement[]): HTMLElement {
  const c = el('div', 'card');
  c.append(...rows);
  return c;
}

// A heading inside a group's page, above a card.
export function heading(text: string): HTMLElement {
  return el('h3', 'sub-heading', text);
}

export function note(text: string): HTMLElement {
  return el('p', 'note', text);
}

export {el};

// --- controls ----------------------------------------------------------------

// A switch. |onChange| gets the new state; set() moves it without firing.
export interface Toggle {
  el: HTMLButtonElement;
  set(on: boolean): void;
}

export function toggle(id: string, onChange: (on: boolean) => void): Toggle {
  const b = el('button', 'toggle');
  b.id = id;
  b.setAttribute('role', 'switch');
  b.appendChild(el('span', 'knob'));
  const set = (on: boolean) => {
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  };
  b.addEventListener('click', e => {
    e.stopPropagation();
    const on = !b.classList.contains('on');
    set(on);
    onChange(on);
  });
  return {el: b, set};
}

// A row whose control is a switch, the whole row clickable.
export function toggleRow(o: RowOptions & {id: string}, onChange: (on: boolean) => void):
    {row: HTMLElement, toggle: Toggle} {
  const t = toggle(o.id, onChange);
  const r = row({...o, id: `${o.id}-row`, control: t.el});
  r.classList.add('clickable');
  r.addEventListener('click', () => t.el.click());
  return {row: r, toggle: t};
}

// A few choices side by side, one selected.
export interface Segmented<T> {
  el: HTMLElement;
  set(value: T): void;
}

export function segmented<T>(id: string, choices: Array<[T, string]>,
                             onChange: (value: T) => void): Segmented<T> {
  const box = el('div', 'seg');
  box.id = id;
  box.setAttribute('role', 'radiogroup');
  const buttons = choices.map(([value, label]) => {
    const b = el('button', '', label);
    b.dataset['value'] = String(value);
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => {
      set(value);
      onChange(value);
    });
    box.appendChild(b);
    return b;
  });
  const set = (value: T) => {
    buttons.forEach((b, i) => {
      const on = choices[i]![0] === value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
  };
  return {el: box, set};
}

// A choice of options each with a line under it: rows with a radio each.
export interface Radios<T> {
  rows: HTMLElement[];
  set(value: T): void;
}

export function radios<T>(name: string, choices: Array<{value: T, label: string, sub: string}>,
                          onChange: (value: T) => void): Radios<T> {
  const dots: HTMLElement[] = [];
  const rows = choices.map(c => {
    const dot = el('span', 'radio');
    dots.push(dot);
    // A usable id whatever the value: M157's search engine ids are "db:3",
    // and "#search-engine-db:3" isn't a selector (LOAF-432).
    const r = row({label: c.label, sub: c.sub, control: dot,
                   id: `${name}-${String(c.value).replace(/[^A-Za-z0-9_-]/g, '-')}`});
    r.classList.add('clickable', 'radio-row');
    r.setAttribute('role', 'radio');
    r.tabIndex = 0;
    const pick = () => {
      set(c.value);
      onChange(c.value);
    };
    r.addEventListener('click', pick);
    r.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
    // The dot goes on the left, as a radio's does.
    r.prepend(dot);
    return r;
  });
  const set = (value: T) => {
    choices.forEach((c, i) => {
      const on = c.value === value;
      dots[i]!.classList.toggle('on', on);
      rows[i]!.setAttribute('aria-checked', String(on));
    });
  };
  return {rows, set};
}

export function button(label: string, onClick: () => void, id = ''): HTMLButtonElement {
  const b = el('button', 'btn', label);
  if (id) {
    b.id = id;
  }
  b.addEventListener('click', e => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

// A question over the whole window (LOAF-269): the page's first. Resolves
// true for |confirm|, false for Cancel, Esc or a click outside.
export function confirmDialog(o: {id: string, title: string, body: string, confirm: string}):
    Promise<boolean> {
  return new Promise(resolve => {
    const shade = el('div', 'dialog-shade');
    shade.id = o.id;
    const box = el('div', 'dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', o.title);
    box.append(el('h3', 'dialog-title', o.title), el('p', 'dialog-body', o.body));
    const done = (answer: boolean) => {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve(answer);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      }
    };
    const cancel = button('Cancel', () => done(false), `${o.id}-cancel`);
    const ok = button(o.confirm, () => done(true), `${o.id}-confirm`);
    ok.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(cancel, ok);
    box.append(bar);
    shade.append(box);
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done(false);
      }
    });
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    ok.focus();
  });
}
