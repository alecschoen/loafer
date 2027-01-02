// A theme as Loafer's window looks in it, for the one making it (LOAF-592):
// the sidebar's own style sheets over a still copy of its markup, so what is
// chosen shows as it will be. In a shadow root of its own, so neither page's
// rules reach the other, with an html and a body in it as those sheets expect.
//
// Nothing here does anything: it can't be pressed, reached with the keyboard or
// read out. A theme's names and colours only ever get in as text and as values
// dressSample() sets.
import {lucideIcon} from './lucide_icons.js';
import {el} from './rows.js';
import {dressSample, profileShades} from '//resources/js/loafer_space_colors.js';
import type {Theme, ThemeLook} from '//resources/js/loafer_space_colors.js';

const SHEETS = [
  'chrome://resources/css/loafer_tokens.css',
  'preview/sidebar.css',
  'preview/themes.css',
  'preview.css',
];

function button(id: string, icon: string, cls = 'nb'): HTMLElement {
  const b = el('button', cls);
  b.id = id;
  b.append(lucideIcon(icon));
  return b;
}

// Any site's icon: a rounded square in |color|.
function site(e: HTMLElement, name: string, color: string): HTMLElement {
  e.dataset['letter'] = name[0]!;
  e.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${
          color}"/></svg>`)}")`;
  return e;
}

function rowOf(name: string, color: string, cls: string): HTMLElement {
  const r = el('div', `tab ${cls}`);
  const icon = site(el('span', 'fi f-blue has-icon', name.slice(0, 2)), name, color);
  if (cls === 'pin-slot') {
    // A pinned site's icon, and its letter in a theme that shows those.
    const box = el('span', 'ib');
    box.append(icon);
    r.append(box, el('span', 'zbar'));
  } else {
    r.append(icon);
  }
  r.append(el('span', 't', name));
  if (cls === 'active') {
    const acts = el('span', 'acts'), close = el('span', 'x');
    close.append(lucideIcon('x'));
    acts.append(close);
    r.append(acts);
  }
  return r;
}

function space(name: string, icon: string, on: boolean): HTMLElement {
  const b = el('button', on ? 'sp on' : 'sp');
  b.dataset['space'] = name;
  const glyph = el('span', 'glyph is-icon');
  glyph.append(lucideIcon(icon));
  b.append(glyph, el('span', 'sp-name ox', name));
  return b;
}

function sidebar(): HTMLElement {
  const body = document.createElement('body');

  const top = el('header', 'topbar');
  const dots = el('div', 'wincontrols');
  dots.append(...['close', 'min', 'max'].map(c => el('button', `wc ${c}`)));
  const nav = el('div', 'navrow');
  nav.append(button('menu', 'ellipsis'), button('toggle-sidebar', 'panel-left'), el('span', 'gap'),
             button('back', 'arrow-left'), button('fwd', 'arrow-right'), button('reload', 'rotate-cw'));
  const chip = el('div', 'urlchip');
  const open = el('button', 'urlopen'), mark = el('span', 'secmark');
  mark.append(lucideIcon('lock'));
  open.append(mark, el('span', 'host', 'example.org'));
  const key = el('span', 'key ox', 'Ctrl L');
  key.id = 'address-key';
  chip.append(open, key, button('site-controls', 'sliders-horizontal', 'sc-btn'));
  top.append(dots, nav, chip);

  const favs = el('div', 'favs'), favRow = el('div', 'fav-row');
  favRow.append(...[['Wikipedia', '#c4ccd8'], ['Garden', '#4fb286'], ['Maps', '#e0a458']].map(
      ([name, color]) => site(el('button', 'fav', name![0]), name!, color!)));
  favs.append(favRow);

  const head = el('div', 'space-head'), glyph = el('span', 'space-dot');
  const house = el('span', 'glyph is-icon');
  house.append(lucideIcon('house'));
  glyph.append(house);
  head.append(glyph, el('span', 'space-name', 'Personal'), el('span', 'space-profile', 'W'),
              el('span', 'space-count ox', '1 of 3'));

  const lists = el('div', 'lists');
  const pins = el('div', 'tabs pinned-list'), today = el('div', 'tabs today-list');
  pins.append(rowOf('Wikipedia', '#c4ccd8', 'pin-slot'), rowOf('Recipes', '#d87060', 'pin-slot'),
              rowOf('Library', '#8d7fd9', 'pin-slot'));
  const divider = el('div', 'divider'), clear = el('button', 'clear');
  clear.append(lucideIcon('arrow-down'), 'Clear');
  divider.append(el('span', 'rule'), clear);
  const add = el('button', 'newtab');
  add.append(lucideIcon('plus'), 'New Tab');
  today.append(add, rowOf('Example page', '#e08a50', 'active'), rowOf('Slip-on shoes', '#6aa9e0', ''));
  lists.append(pins, divider, today);

  const card = el('div', 'wn-card dl-card'), text = el('span', 'wn-text'), icon = el('span', 'wn-ic');
  icon.append(lucideIcon('arrow-down-to-line'));
  text.append(el('span', 'wn-title', 'report.pdf'), el('span', 'wn-sub', '4.2 of 6.6 MB · 8 s left'));
  card.append(icon, text, el('span', 'dl-line'));

  const foot = el('footer'), spaces = el('span', 'spaces');
  spaces.id = 'spaces';
  spaces.append(space('Personal', 'house', true), space('Work', 'briefcase', false),
                space('Garden', 'leaf', false));
  foot.append(button('downloads', 'arrow-down-to-line'), spaces, button('newspace', 'plus'));

  body.append(top, favs, head, lists, card, foot);
  return body;
}

function page(): HTMLElement {
  const p = el('div', 'pv-page');
  p.append(...[['42%', 'big'], ['88%', ''], ['88%', ''], ['68%', '']].map(([width, cls]) => {
    const line = el('span', cls);
    line.style.width = width!;
    return line;
  }));
  return p;
}

function menu(): HTMLElement {
  const m = el('div', 'ctx');
  m.append(...['Pin to this space', 'Rename', 'Duplicate', 'Close tab'].map(
      (label, i) => el('button', i ? 'ctx-item' : 'ctx-item ctx-open', label)));
  return m;
}

export interface ThemePreview {
  el: HTMLElement;
  // Every change is one of these: the theme needn't be kept anywhere.
  show(theme: Theme, look: ThemeLook|undefined): void;
  // Look and feel's own choice, no theme's: the menu row beside the window's
  // buttons.
  setTopOneLine(oneLine: boolean): void;
}

export function themePreview(): ThemePreview {
  const box = el('div', 'theme-preview');
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  const root = box.attachShadow({mode: 'open'});
  const html = document.createElement('html');
  html.className = 'pv no-motion';
  html.append(sidebar(), page(), menu());
  root.append(...SHEETS.map(href => {
    const link = el('link');
    link.rel = 'stylesheet';
    link.href = href;
    return link;
  }), html);
  return {
    el: box,
    show: (theme, look) => {
      // A copy: what is dressed as one of the page's own themes takes that
      // theme's class, whose rules don't reach into the shadow root.
      dressSample(html, structuredClone(theme), look && structuredClone(look));
      html.classList.toggle('lined', theme.values.lines > 0);
      // Its space on some profile, in the blue Settings starts one in.
      const shade = (name: string) => html.style.getPropertyValue(name).trim();
      const chip = html.querySelector<HTMLElement>('.space-profile')!;
      for (const [name, value] of profileShades(
               '#2f7fd1', theme.parts, look ? [look.bg, look.bg2 || look.bg] : [shade('--navy')], shade)) {
        chip.style.setProperty(name, value);
      }
    },
    setTopOneLine: oneLine => html.classList.toggle('top-one', oneLine),
  };
}
