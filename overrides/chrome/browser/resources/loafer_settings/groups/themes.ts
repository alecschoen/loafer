// Themes of one's own (LOAF-592): what Look and feel's cards for them do, the
// view one is made in, and adding one from a file.
//
// A theme here is only an object in a theme file's shape, shown by
// dressSample(); the browser reads it with the same strict reader whatever it
// came from (loafer::ParseTheme()), and nothing outside the preview changes
// before Save.
import {handler} from '../browser_proxy.js';
import {closeColour, colourButton, colourOpen} from '../colour_button.js';
import {prefsNow} from '../loafer_prefs.js';
import {button, card, confirmDialog, el, icon, iconButton, row, segmented} from '../rows.js';
import {themePreview} from '../theme_preview.js';
import {contrast, dressSample, isOwnTheme, luminance, mixHex, mixHexAt, themeById, themePicture, THEMES} from '//resources/js/loafer_space_colors.js';
import type {Theme, ThemeLook} from '//resources/js/loafer_space_colors.js';

// As many as loafer::shell::kMaxOwnThemes, and a theme's looks and its texts'
// room, as loafer_themes.cc has them.
const MOST_THEMES = 24;
const MOST_LOOKS = 4;
const MOST_TEXT = 40;
const FULL = `You have ${MOST_THEMES} themes of your own, as many as Loafer keeps. ` +
    'Delete one to make or add another.';

const READS = 4.5;
const INK = ['#ffffff', '#111111'];

// The fonts themes can have, as a person knows them.
const FONT_NAMES: {[id: string]: string} = {
  'open-sans': 'Open Sans',
  'inter': 'Inter',
  'inter-tight': 'Inter Tight',
  'atkinson-next': 'Atkinson Hyperlegible',
  'nunito': 'Nunito',
  'source-sans-3': 'Source Sans 3',
  'jetbrains-mono': 'JetBrains Mono',
  'dm-serif-display': 'DM Serif Display',
  'instrument-serif': 'Instrument Serif',
  'archivo-black': 'Archivo Black',
  'fredoka': 'Fredoka',
  'caveat': 'Caveat',
};
// Those that read well as small text.
const TEXT_FONTS = ['open-sans', 'inter-tight', 'atkinson-next', 'nunito', 'jetbrains-mono'];

const PARTS: Array<[string, string, Array<[string, string]>]> = [
  ['names', 'Space name', [['small', 'Small'], ['large', 'Large'], ['banner', 'Banner']]],
  ['profile', 'Profile icon', [['circle', 'Circle'], ['tile', 'Tile'], ['ring', 'Ring'], ['letter', 'Letter']]],
  ['profile_color', 'Its colour', [['profile', 'The profile\'s'], ['theme', 'The theme\'s']]],
  ['sites', 'Favourites and pins', [['icons', 'Icons'], ['letters', 'Letters']]],
  ['tiles', 'Favourite tiles', [['filled', 'Filled'], ['outlined', 'Outlined'], ['round', 'Round']]],
  ['rows', 'Pinned rows', [['plain', 'No lines'], ['lined', 'Lines']]],
  ['chosen', 'Open tab', [['soft', 'Soft'], ['reversed', 'Reversed'], ['accent', 'Accent'], ['bar', 'Bar']]],
  ['fields', 'Address', [['filled', 'Field'], ['lined', 'Line'], ['box', 'Box']]],
  ['spaces', 'Spaces at the bottom', [['icons', 'Icons'], ['names', 'Names']]],
  ['buttons', 'Window buttons', [['dots', 'Dots'], ['rings', 'Rings']]],
];

// What a file asked for that this Loafer doesn't have, by the reader's names.
const UNKNOWN: {[key: string]: string} = {
  names: 'the space\'s name',
  sites: 'favourites and pins',
  tiles: 'favourite tiles',
  rows: 'pinned rows',
  fields: 'the address',
  spaces: 'the spaces at the bottom',
  chosen: 'the open tab',
  buttons: 'the window\'s buttons',
  profile: 'the profile\'s icon',
  profile_color: 'the profile icon\'s colour',
  font: 'its text',
  heading_font: 'its names',
  text_size: 'its text\'s size',
  icon_lines: 'its icons',
  shadow_kind: 'its shadows',
  spacing: 'its spacing',
  pattern: 'its background',
};

const ownThemes = () => THEMES.filter(isOwnTheme);

// |text|, cut to what the reader takes: it counts bytes.
function fit(text: string): string {
  const all = [...text.trim()];
  while (new TextEncoder().encode(all.join('')).length > MOST_TEXT) {
    all.pop();
  }
  return all.join('').trim();
}

// "A", "A and B", "A, B and C".
function listed(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

export function madeBy(theme: Theme): string {
  return theme.made_by ? `Made by ${theme.made_by}.` : 'Made by you.';
}

// --- a look's colours --------------------------------------------------------

const isDrawn = (theme: Theme) => ['dots', 'grid', 'lines'].includes(theme.values.pattern);

// What a look's text is read on: its background, and the other end of a fade or
// a pattern's marks.
function grounds(theme: Theme, look: ThemeLook): string[] {
  return [look.bg, look.bg2 || '', isDrawn(theme) && look.mark || ''].filter(Boolean);
}
const worst = (text: string, on: string[]) => Math.min(...on.map(c => contrast(text, c)));

// A look's lines, unless someone picked their colour: thick ones are drawn in
// the text's.
function lineOf(theme: Theme, look: ThemeLook): string {
  const base = look.bg2 ? mixHex(look.bg, look.bg2) : look.bg;
  return theme.values.lines > 2 ? look.on : mixHexAt(base, look.on, .32);
}
// The looks whose lines were picked: they keep them.
const pickedLines = new WeakSet<ThemeLook>();

// The colours nobody picks, from those they did: quiet text, still readable
// wherever the text is; lines; and whether the text is the dark one.
function derive(theme: Theme, look: ThemeLook) {
  const on = grounds(theme, look), base = look.bg2 ? mixHex(look.bg, look.bg2) : look.bg;
  look.dim = look.on;
  for (let part = .62; part < 1; part += .04) {
    const dim = mixHexAt(base, look.on, part);
    if (worst(dim, on) >= READS) {
      look.dim = dim;
      break;
    }
  }
  if (!pickedLines.has(look)) {
    look.line = lineOf(theme, look);
  }
  look.dark_text = luminance(look.on) < luminance(base);
}

// Black or white text, whichever reads better, and the background only as far
// towards the other as it takes.
function makeReadable(theme: Theme, look: ThemeLook) {
  const on = grounds(theme, look);
  look.on = INK.reduce((a, b) => worst(b, on) > worst(a, on) ? b : a);
  const away = look.on === INK[0] ? '#000000' : '#ffffff';
  const {bg, bg2, mark} = look;
  for (let part = 0; worst(look.on, grounds(theme, look)) < READS; part += .05) {
    look.bg = mixHexAt(bg, away, Math.min(part, 1));
    if (bg2) {
      look.bg2 = mixHexAt(bg2, away, Math.min(part, 1));
    }
    if (mark && isDrawn(theme)) {
      look.mark = mixHexAt(mark, away, Math.min(part, 1));
    }
  }
  derive(theme, look);
}

// --- the view one is made in ---------------------------------------------------

interface Creator {
  // True once it is closed: there was nothing unsaved, or it may go.
  leave(): Promise<boolean>;
}
let creator: Creator|null = null;

// Closes the view if it is open, asking first if something in it isn't saved.
export function leaveCreator(): Promise<boolean> {
  return creator ? creator.leave() : Promise.resolve(true);
}

function range(id: string, label: string, max: number, step: number, words: (n: number) => string,
               onChange: (n: number) => void) {
  const input = el('input', 'range');
  input.type = 'range';
  input.id = id;
  input.min = '0';
  input.max = String(max);
  input.step = String(step);
  input.setAttribute('aria-label', label);
  const value = el('span', 'range-value');
  const show = () => {
    value.textContent = words(Number(input.value));
    input.setAttribute('aria-valuetext', value.textContent);
  };
  input.addEventListener('input', () => {
    show();
    onChange(Number(input.value));
  });
  const control = el('div', 'range-control');
  control.append(input, value);
  return {
    row: row({label, control}),
    set: (n: number) => {
      input.value = String(n);
      show();
    },
  };
}

function choices<T extends string>(id: string, label: string, options: Array<[T, string]>,
                                   onChange: (value: T) => void) {
  const s = segmented<T>(id, options, onChange);
  s.el.setAttribute('aria-label', label);
  return {...s, row: row({label, control: s.el})};
}

function select(id: string, label: string, onChange: (value: string) => void) {
  const s = el('select', 'select');
  s.id = id;
  s.setAttribute('aria-label', label);
  s.addEventListener('change', () => onChange(s.value));
  return {
    el: s,
    set: (options: Array<[string, string]>, value: string) => {
      s.replaceChildren(...options.map(([v, name]) => {
        const o = el('option', '', name);
        o.value = v;
        return o;
      }));
      s.value = value;
    },
  };
}

function nameField(id: string, label: string, onInput: (text: string) => void): HTMLInputElement {
  const f = el('input', 'field');
  f.id = id;
  f.maxLength = MOST_TEXT;
  f.autocomplete = 'off';
  f.spellcheck = false;
  f.setAttribute('aria-label', label);
  f.addEventListener('input', () => onInput(f.value));
  return f;
}

// A copy of |from| to change: no one's description, nor whoever made it.
function startFrom(from: Theme): Theme {
  const copy = structuredClone(from);
  copy.description = '';
  delete copy.made_by;
  copy.name = fit(from.name.startsWith('My ') ? `${from.name} 2` : `My ${from.name}`);
  return copy;
}

// Makes a new theme, or edits |own|.
export async function openCreator(own?: Theme) {
  if (!await leaveCreator()) {
    return;
  }
  const back = document.activeElement as HTMLElement | null;
  let id = own?.id || '';
  let theme = own ? structuredClone(own) : startFrom(THEMES[0]!);
  let at = 0;
  let saved = JSON.stringify(theme);
  let named = false;  // the person has typed a name
  // The looks, while colours come from each space.
  let looks: ThemeLook[] = [];
  // The second colour a look had, for a style that is picked again.
  const seconds = new WeakMap<ThemeLook, string>();
  const look = (): ThemeLook|undefined => theme.looks[at];
  if (own) {
    theme.looks.filter(l => l.line !== lineOf(theme, l)).forEach(l => pickedLines.add(l));
  }
  // The names' font for all looks, while colours come from each space.
  let fontBefore = '';
  const isDirty = () => JSON.stringify(theme) !== saved;

  const view = el('section', 'creator');
  view.id = 'theme-creator';
  view.setAttribute('aria-label', own ? 'Edit a theme' : 'Make a theme');
  const status = el('span', 'creator-status');
  status.id = 'creator-status';
  status.setAttribute('role', 'status');
  const say = (text: string) => {
    status.textContent = text;
    status.title = text;
  };

  // Everything drawn again from |theme|.
  const sets: Array<() => void> = [];
  const preview = themePreview();
  preview.setTopOneLine(!!prefsNow()?.topOneLine);
  const show = () => {
    for (const set of sets) {
      set();
    }
    preview.show(theme, look());
  };
  const changed = () => {
    say('');
    show();
  };

  // --- its top
  const name = nameField('creator-name', 'Name of the theme', text => {
    theme.name = text;
    named = true;
    say('');
  });
  sets.push(() => {
    if (name.value !== theme.name) {
      name.value = theme.name;
    }
  });
  // As it goes to the browser: a name there always is, and none of the texts
  // too long for the reader.
  const written = (): string => {
    const out = structuredClone(theme);
    out.name = fit(out.name) || 'My theme';
    out.made_by = fit(out.made_by || '');
    if (!out.made_by) {
      delete out.made_by;
    }
    for (const l of out.looks) {
      l.name = fit(l.name) || 'Look';
    }
    return JSON.stringify(out);
  };
  const exportIt = button('Export', async () => {
    const {result, path} = await handler.exportTheme(written());
    if (result === 'saved') {
      const [file, folder] = path.split(/[\\/]/).reverse();
      say(folder ? `Saved in ${folder} as ${file}` : `Saved as ${file}`);
    } else if (result !== 'cancelled') {
      say('It couldn\'t be exported.');
    }
  }, 'creator-export');
  const save = button('Save', async () => {
    const sent = written();
    save.disabled = true;
    const {error, saved: kept} = await handler.saveTheme(id, sent);
    save.disabled = false;
    if (error) {
      say(error === 'limit' ? FULL : `It couldn't be saved: ${error}.`);
      return;
    }
    const was = theme.id, before = theme.looks;
    theme = JSON.parse(sent) as Theme;
    before.forEach((l, i) => pickedLines.has(l) && pickedLines.add(theme.looks[i]!));
    // A new one has the id it was given, and its looks are named after it, as
    // loafer::shell::WithThemeId() did.
    if (!id) {
      id = theme.id = kept;
      theme.looks.forEach((l, i) => l.id = i ? `${kept}-${i + 1}` : kept);
    } else if (was !== id) {
      theme.id = id;
    }
    saved = JSON.stringify(theme);
    start.hidden = true;
    say('Saved. It is in Look and feel now.');
    show();
  }, 'creator-save');
  save.classList.add('primary');
  const top = el('header', 'creator-top drag');
  const goBack = iconButton('arrow-left', 'Back', () => void leaveCreator(), 'creator-back');
  goBack.id = 'creator-back';
  top.append(goBack, name, status,
             exportIt, save);

  // --- what it starts from
  const from = segmented<string>('creator-start', THEMES.map(t => [t.id, t.name]), start_id => {
    const {name: typed} = theme;
    theme = startFrom(themeById(start_id)!);
    if (named) {
      theme.name = typed;
    } else {
      saved = JSON.stringify(theme);
    }
    at = 0;
    looks = [];
    changed();
  });
  from.set(THEMES[0]!.id);
  from.el.setAttribute('aria-label', 'Start from');
  const start = card(el('div', 'row-label', 'Start from'), from.el);
  start.classList.add('creator-start');
  start.hidden = !!own;

  // --- colours
  const source = choices<string>('creator-source', 'Colours come from',
                                 [['theme', 'The theme'], ['space', 'Each space']], from_ => {
    if (from_ === 'space') {
      looks = theme.looks;
      fontBefore = theme.values.heading_font;
      theme.values.heading_font = look()?.heading_font || fontBefore;
      theme.looks = [];
      if (theme.values.pattern === 'gradient') {
        theme.values.pattern = 'plain';
      }
    } else if (!theme.looks.length) {
      theme.looks = looks;
      if (!looks.length) {
        const first: ThemeLook = {
          id: theme.id, name: 'Look 1', bg: '#1e2b4a', on: '#ffffff', dim: '', line: '',
          accent: '#93c2de', dark_text: false, heading_font: theme.values.heading_font,
        };
        theme.looks = [first];
      }
      theme.values.heading_font = looks.length ? fontBefore : '';
      restyle();
    }
    at = 0;
    changed();
  });
  sets.push(() => source.set(theme.looks.length ? 'theme' : 'space'));

  const looksSeg = el('div', 'seg');
  looksSeg.id = 'creator-looks';
  looksSeg.setAttribute('role', 'radiogroup');
  looksSeg.setAttribute('aria-label', 'Looks a space can pick');
  const add = iconButton('plus', 'Add a look', () => {
    const next = structuredClone(look()!);
    let n = 2;
    while (theme.looks.some(l => l.id === `${theme.id}-${n}`)) {
      n++;
    }
    next.id = `${theme.id}-${n}`;
    next.name = `Look ${theme.looks.length + 1}`;
    if (pickedLines.has(look()!)) {
      pickedLines.add(next);
    }
    at = theme.looks.push(next) - 1;
    changed();
  }, 'creator-add');
  add.id = 'creator-add';
  const looksControl = el('div', 'controls');
  looksControl.append(looksSeg, add);
  const looksRow = row({label: 'Looks a space can pick', control: looksControl});
  looksRow.classList.add('wide');
  sets.push(() => {
    looksRow.hidden = !theme.looks.length;
    add.disabled = theme.looks.length >= MOST_LOOKS;
    add.title = add.disabled ? `${MOST_LOOKS} looks at most` : 'Add a look';
    const focused = looksSeg.contains(document.activeElement);
    looksSeg.replaceChildren(...theme.looks.map((l, i) => {
      const b = el('button', i === at ? 'on' : '', l.name || 'Look');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === at));
      b.addEventListener('click', () => {
        at = i;
        show();
      });
      return b;
    }));
    if (focused) {
      looksSeg.querySelector<HTMLElement>('.on')?.focus();
    }
  });

  const lookName = nameField('creator-look-name', 'Name of this look', text => {
    look()!.name = text;
    changed();
  });
  const remove = button('Remove', () => {
    theme.looks.splice(at, 1);
    at = Math.max(0, at - 1);
    changed();
  }, 'creator-look-remove');
  const lookNameControl = el('div', 'controls');
  lookNameControl.append(lookName, remove);
  const lookNameRow = row({label: 'Name of this look', control: lookNameControl});
  sets.push(() => {
    lookNameRow.hidden = !theme.looks.length;
    remove.hidden = theme.looks.length < 2;
    const now = look()?.name || '';
    if (lookName.value !== now) {
      lookName.value = now;
    }
  });

  // Each look's own.
  const names = select('creator-names-font', 'Font of the names', v => {
    const l = look();
    if (l) {
      // One for all of them, as a file can have, becomes each one's first.
      theme.looks.forEach(other => other.heading_font ||= theme.values.heading_font);
      theme.values.heading_font = '';
      l.heading_font = v;
    } else {
      theme.values.heading_font = v;
    }
    changed();
  });
  const namesRow = row({label: 'Font of the names', control: names.el});
  sets.push(() => names.set([['', 'As the rest'], ...Object.entries(FONT_NAMES)],
                            look()?.heading_font || theme.values.heading_font));

  const setSecond = (l: ThemeLook, hex: string) => {
    seconds.set(l, hex);
    delete l.bg2;
    delete l.mark;
    if (theme.values.pattern === 'gradient') {
      l.bg2 = hex;
    } else if (isDrawn(theme)) {
      l.mark = hex;
    }
  };
  // Every look in the background style there is now.
  const restyle = () => {
    for (const l of theme.looks) {
      setSecond(l, l.bg2 || seconds.get(l) || (isDrawn(theme) && l.mark) ||
                   mixHexAt(l.bg, l.on, isDrawn(theme) ? .12 : .25));
      derive(theme, l);
    }
  };
  const colour = (cid: string, label: string, put: (l: ThemeLook, hex: string) => void) =>
      colourButton(cid, label, hex => {
        const l = look()!;
        put(l, hex);
        derive(theme, l);
        changed();
      });
  const bg = colour('creator-bg', 'Background', (l, hex) => l.bg = hex);
  const fades = colour('creator-fades', 'Fades to', setSecond);
  const marks = colour('creator-mark', 'Pattern', setSecond);
  const on = colour('creator-text', 'Text', (l, hex) => l.on = hex);
  const line = colour('creator-line', 'Lines', (l, hex) => {
    pickedLines.add(l);
    l.line = hex;
  });
  const accent = colour('creator-accent', 'Accent', (l, hex) => l.accent = hex);
  const colours = el('div', 'row creator-colours');
  colours.append(bg.el, fades.el, marks.el, on.el, line.el, accent.el);
  const ownColours = el('div', 'row note', 'Every space keeps the colour picked for it, as in Loafer\'s own look.');
  sets.push(() => {
    const l = look();
    colours.hidden = !l;
    ownColours.hidden = !!l;
    if (l) {
      bg.set(l.bg);
      fades.el.hidden = !l.bg2;
      fades.set(l.bg2 || l.bg);
      marks.el.hidden = !isDrawn(theme);
      marks.set(l.mark || l.bg);
      on.set(l.on);
      line.set(l.line);
      accent.set(l.accent);
    }
  });

  const style = choices<string>('creator-pattern', 'Background style', [
    ['plain', 'Plain'], ['gradient', 'Gradient'], ['dots', 'Dots'], ['grid', 'Grid'], ['lines', 'Lines'],
  ], pattern => {
    theme.values.pattern = pattern;
    // A colour for a fade isn't one for marks.
    for (const l of theme.looks) {
      const was = l.bg2 ? 'gradient' : l.mark ? 'marks' : '';
      if (was && was !== (pattern === 'gradient' ? 'gradient' : 'marks')) {
        delete l.bg2;
        delete l.mark;
        seconds.delete(l);
      }
    }
    restyle();
    changed();
  });
  sets.push(() => {
    style.set(theme.looks.some(l => l.bg2) && !isDrawn(theme) ? 'gradient' : theme.values.pattern);
    // Each space's own colour fades or doesn't by the space.
    style.el.querySelector<HTMLElement>('[data-value="gradient"]')!.hidden = !theme.looks.length;
  });

  const warning = el('div', 'row creator-warning');
  warning.id = 'creator-warning';
  warning.setAttribute('role', 'status');
  const fix = button('Make it readable', () => {
    makeReadable(theme, look()!);
    changed();
    on.el.focus();
  }, 'creator-readable');
  sets.push(() => {
    const l = look(), hard = !!l && worst(l.on, grounds(theme, l)) < READS;
    if (hard !== !!warning.childElementCount) {
      warning.replaceChildren(...hard ? [
        icon('warning'), el('span', 'row-text', 'This text is hard to read on this background.'), fix,
      ] : []);
    }
    warning.classList.toggle('shown', hard);
  });

  // --- shape and text
  const px = (none: string) => (n: number) => n ? `${n} px` : none;
  const corners = range('creator-corners', 'Corners', 22, 1, px('Square'), n => {
    theme.values.corners = n;
    changed();
  });
  const lines = range('creator-lines', 'Lines', 4, .5, px('None'), n => {
    const bold = theme.values.lines > 2;
    theme.values.lines = n;
    // Thick lines are drawn in the text's colour.
    if (bold !== n > 2) {
      theme.looks.forEach(l => derive(theme, l));
    }
    changed();
  });
  const shadows = range('creator-shadows', 'Shadows', 100, 5, n => n ? `${n}%` : 'None', n => {
    theme.values.shadow = n;
    changed();
  });
  const kind = choices<string>('creator-shadow-kind', 'Kind of shadow', [['soft', 'Soft'], ['hard', 'Hard']], v => {
    theme.values.shadow_kind = v;
    changed();
  });
  const spacing = choices<string>('creator-spacing', 'Spacing',
                                  [['tight', 'Tight'], ['normal', 'Normal'], ['roomy', 'Roomy']], v => {
    theme.values.spacing = v;
    changed();
  });
  const textSize = choices<string>('creator-text-size', 'Text size',
                                   [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']], v => {
    theme.values.text_size = v;
    changed();
  });
  const iconLines = choices<string>('creator-icon-lines', 'Icons', [['thin', 'Thin'], ['normal', 'Normal']], v => {
    theme.values.icon_lines = v;
    changed();
  });
  const caps = choices<string>('creator-caps', 'Names in capitals', [['off', 'Off'], ['on', 'On']], v => {
    theme.values.caps = v === 'on';
    changed();
  });
  // Beside the space's name, whichever size it has (LOAF-597).
  const number = choices<string>('creator-number', 'Space number', [['off', 'Off'], ['on', 'On']], v => {
    theme.values.number = v === 'on';
    changed();
  });
  const spaceIcon = choices<string>('creator-icon', 'Space icon', [['off', 'Off'], ['on', 'On']], v => {
    theme.values.icon = v === 'on';
    changed();
  });
  const rest = select('creator-font', 'Font of the rest', v => {
    theme.values.font = v;
    changed();
  });
  const restRow = row({label: 'Font of the rest', control: rest.el});
  sets.push(() => {
    const v = theme.values, text = [...new Set([...TEXT_FONTS, v.font])].filter(Boolean);
    corners.set(v.corners);
    lines.set(v.lines);
    shadows.set(v.shadow);
    kind.set(v.shadow_kind);
    spacing.set(v.spacing);
    textSize.set(v.text_size);
    iconLines.set(v.icon_lines);
    caps.set(v.caps ? 'on' : 'off');
    number.set(v.number ? 'on' : 'off');
    spaceIcon.set(v.icon ? 'on' : 'off');
    rest.set([['', 'The font you chose'], ...text.map(f => [f, FONT_NAMES[f] || f] as [string, string])], v.font);
  });

  // --- parts
  const parts = PARTS.map(([part, label, options]) => {
    const s = choices<string>(`creator-${part}`, label, options, v => {
      theme.parts[part] = v;
      changed();
    });
    if (part === 'profile_color') {
      s.el.setAttribute('aria-label', 'Colour of the profile icon');
    }
    sets.push(() => s.set(theme.parts[part]!));
    return s.row;
  });

  // --- sharing
  const maker = nameField('creator-made-by', 'Made by', text => {
    theme.made_by = text;
    if (!text) {
      delete theme.made_by;
    }
    say('');
  });
  sets.push(() => {
    if (maker.value !== (theme.made_by || '')) {
      maker.value = theme.made_by || '';
    }
  });

  const title = (text: string) => el('h2', 'creator-heading', text);
  // What is beside the name right after it.
  const [nameRow, profileRow, profileColourRow, ...otherRows] = parts;
  const partsCard = card(nameRow!, profileRow!, profileColourRow!, spaceIcon.row, number.row, ...otherRows);
  partsCard.classList.add('creator-parts');
  const controls = el('div', 'creator-controls');
  controls.append(
      start,
      title('Colours'),
      card(source.row, looksRow, lookNameRow, namesRow, colours, ownColours, style.row, warning),
      title('Shape and text'),
      card(corners.row, lines.row, shadows.row, kind.row, spacing.row, textSize.row, iconLines.row, caps.row,
           restRow),
      title('Parts'), partsCard,
      title('Sharing'),
      card(row({label: 'Made by (optional)', control: maker,
                sub: 'Goes with the theme to whoever you give it to. Loafer never fills it in.'})));
  const main = el('div', 'creator-main'), scroll = el('div', 'creator-scroll');
  main.append(controls, preview.el);
  scroll.append(main);
  view.append(top, scroll);

  const close = () => {
    closeColour();
    document.removeEventListener('keydown', onKey);
    view.remove();
    document.documentElement.classList.remove('creating');
    creator = null;
    if (back?.isConnected) {
      back.focus();
    } else {
      // The cards were drawn again.
      document.getElementById(id ? `edit-${id}` : 'make-theme')?.focus();
    }
  };
  let asking = false;
  creator = {
    leave: async () => {
      if (asking) {
        return false;
      }
      if (isDirty()) {
        asking = true;
        const leave = await confirmDialog({
          id: 'creator-leave', title: 'Leave without saving?',
          body: `What you changed in ${fit(theme.name) || 'this theme'} will be lost.`, confirm: 'Leave',
        });
        asking = false;
        if (!leave) {
          return false;
        }
      }
      close();
      return true;
    },
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !colourOpen() && !asking &&
        !view.querySelector('select:open')) {
      e.preventDefault();
      void leaveCreator();
    }
  };
  document.addEventListener('keydown', onKey);
  document.documentElement.classList.add('creating');
  document.getElementById('win')!.append(view);
  show();
  name.focus();
}

// --- the cards' buttons ----------------------------------------------------------

async function askDelete(theme: Theme) {
  const {spaces, everywhere} = await handler.getThemeUse(theme.id);
  const one = spaces.length === 1;
  const used = [
    spaces.length ? `${listed(spaces)} ${one ? 'uses' : 'use'} it, and ${one ? 'goes' : 'go'} back to the theme for everywhere.` : '',
    everywhere ? 'It is the theme for everywhere, which will be Loafer again.' : '',
  ].filter(Boolean).join(' ') || 'No space uses it.';
  if (await confirmDialog({
        id: 'delete-theme', title: `Delete ${theme.name}?`,
        body: `${used} It can't be brought back, so export it first if you want to keep it.`, confirm: 'Delete',
      })) {
    handler.deleteTheme(theme.id);
  }
}

// Edit, Export and Delete, under an own theme's card. |say| tells how it went.
export function ownThemeButtons(theme: Theme, say: (text: string) => void): HTMLElement {
  const box = el('div', 'theme-acts');
  const act = (label: string, id: string, onClick: () => void) => {
    const b = button(label, onClick, `${id}-${theme.id}`);
    b.setAttribute('aria-label', `${label} ${theme.name}`);
    return b;
  };
  box.append(
      act('Edit', 'edit', () => void openCreator(themeById(theme.id))),
      act('Export', 'export', async () => {
        const {result, path} = await handler.exportTheme(JSON.stringify(theme));
        if (result === 'saved') {
          say(`${theme.name} is saved as ${path.split(/[\\/]/).pop()}.`);
        } else if (result !== 'cancelled') {
          say(`${theme.name} couldn't be exported.`);
        }
      }),
      act('Delete', 'delete', () => void askDelete(theme)));
  return box;
}

// "Make a theme" and "Add from a file", and the line under them.
export function themeMaker(): {el: HTMLElement, say: (text: string) => void, update: () => void} {
  const box = el('div', 'theme-maker'), bar = el('div', 'controls');
  const said = el('p', 'note');
  said.id = 'themes-status';
  said.setAttribute('role', 'status');
  const say = (text: string) => {
    said.textContent = text;
  };
  const make = button('Make a theme', () => void openCreator(), 'make-theme');
  make.prepend(icon('plus'));
  const add = button('Add from a file', () => void addFromFile(say), 'add-theme');
  add.prepend(icon('file'));
  bar.append(make, add);
  box.append(bar, said);
  return {
    el: box,
    say,
    update: () => {
      const full = ownThemes().length >= MOST_THEMES;
      make.disabled = add.disabled = full;
      if (full) {
        say(FULL);
      } else if (said.textContent === FULL) {
        say('');
      }
    },
  };
}

// --- from a file -----------------------------------------------------------------

async function addFromFile(say: (text: string) => void) {
  say('');
  const {file} = await handler.chooseThemeFile();
  if (file.result === 'cancelled') {
    return;
  }
  if (file.result !== 'ok') {
    say(`This isn't a theme Loafer can add. ${file.error}.`);
    return;
  }
  const theme = JSON.parse(file.theme) as Theme;
  if (!await askAdd(theme, file.unknown, file.replaces)) {
    return;
  }
  const {error} = await handler.addTheme(file.theme);
  say(error === 'limit' ? FULL : error ? `It couldn't be added: ${error}.` : `${theme.name} is added.`);
}

// "This theme uses a style for the address that this version of Loafer doesn't
// have.", for what the reader left out.
function missing(unknown: string[]): string {
  const known = unknown.map(u => UNKNOWN[u]).filter(u => u !== undefined);
  if (!known.length) {
    return 'This theme has something that this version of Loafer doesn\'t know. It is left out.';
  }
  return `This theme uses a style for ${listed(known)} that this version of Loafer doesn't have. ` +
      `You'll see Loafer's own there.`;
}

function askAdd(theme: Theme, unknown: string[], replaces: string): Promise<boolean> {
  return new Promise(resolve => {
    const shade = el('div', 'dialog-shade');
    shade.id = 'add-theme-dialog';
    const box = el('div', 'dialog dialog-wide add-theme');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Add this theme?');
    const pics = el('div', 'add-pics');
    pics.append(...(theme.looks.length ? theme.looks : [undefined]).map(look => {
      const pic = themePicture();
      dressSample(pic, theme, look);
      return pic;
    }));
    const about = card(...[
      ['Name', theme.name],
      ['Made by', theme.made_by || 'Not said'],
      ['Looks', theme.looks.length ? listed(theme.looks.map(l => l.name)) : 'Each space\'s own colours'],
    ].map(([label, value]) => row({label: label!, control: el('span', 'add-value', value)})));
    box.append(el('h3', 'dialog-title', 'Add this theme?'), pics, about);
    const warn = (text: string, id: string) => {
      const line = el('p', 'add-warning');
      line.id = id;
      line.append(icon('warning'), el('span', '', text));
      box.append(line);
    };
    if (unknown.length) {
      warn(missing(unknown), 'add-theme-unknown');
    }
    if (replaces) {
      warn(`You already have this theme, as ${replaces}. This one takes its place, wherever it is used.`,
           'add-theme-replaces');
    }
    const done = (yes: boolean) => {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      document.getElementById('add-theme')?.focus();
      resolve(yes);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(false);
      }
    };
    const yes = button(replaces ? 'Replace' : 'Add theme', () => done(true), 'add-theme-yes');
    yes.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(button('Cancel', () => done(false), 'add-theme-no'), yes);
    box.append(bar);
    shade.append(box);
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done(false);
      }
    });
    document.addEventListener('keydown', onKey, true);
    document.getElementById('win')!.append(shade);
    yes.focus();
  });
}
