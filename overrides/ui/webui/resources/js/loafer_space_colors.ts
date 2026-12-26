// A space's colour turned into its shades (LOAF-73, LOAF-76), one rule for
// every Loafer page: chrome://resources/js/loafer_space_colors.js. The
// sidebar, Settings and history import it (LOAF-588); each had a copy. The
// command bar and site controls get their values from the sidebar.
//
// Native menus, prompts and Chromium's own pages are coloured in C++ by the
// same rule: GlowShades() and the mixers in loafer_space_color_mixer.cc, and
// SpacesService::SidebarDarkText(). verify-space-colors.mjs compares the two
// for a set of colours, so a change to one alone fails.

import {loadTimeData} from './load_time_data.js';

export const TEXT_LIGHT = '#FFFFFF';
export const TEXT_DARK = '#0E1621';

export type SpaceVars = Array<[string, string]>;

// Relative luminance (sRGB, gamma-corrected) of "#rrggbb".
export function luminance(hex: string): number {
  const v = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * v(0) + 0.7152 * v(1) + 0.0722 * v(2);
}

export function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// "#rrggbb" |t| of the way from |a| to |b|.
export function mixHexAt(a: string, b: string, t: number): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map(i => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * t)
                                      .toString(16).padStart(2, '0')).join('');
}

// The midpoint of two colours.
export function mixHex(a: string, b: string): string {
  return mixHexAt(a, b, 0.5);
}

// Auto's rule for one colour: dark text once its luminance passes 0.45. It
// favours light text on mid colours on purpose, and Alec likes it as it is.
export function takesDarkText(color: string): boolean {
  return luminance(color) > 0.45;
}

// The colours text sits on: the one colour, or a gradient's two ends and its
// middle.
function worstContrast(text: string, color: string, color2: string): number {
  const stops = color2 ? [color, mixHex(color, color2), color2] : [color];
  return Math.min(...stops.map(c => contrast(text, c)));
}

// Auto on a gradient (LOAF-73). It used to be judged by its midpoint alone;
// when its two ends fall on opposite sides of the line the midpoint says
// little about either end, and the text could be unreadable at one of them
// (Alec, 2026-09-23). Now: ends on the same side keep the one-colour rule;
// ends on opposite sides get whichever text reads better at its worst spot,
// by contrast ratio.
export function autoDarkText(color: string, color2: string): boolean {
  if (!color2 || takesDarkText(color) === takesDarkText(color2)) {
    return takesDarkText(color2 ? mixHex(color, color2) : color);
  }
  return worstContrast(TEXT_DARK, color, color2) > worstContrast(TEXT_LIGHT, color, color2);
}

// The themes (LOAF-594), as loafer_themes.cc has them: this page's data source
// carries them (loafer::shell::AddThemesToSource), so they are here before the
// first paint. The shape is a theme's file's.

// One of a theme's looks. A space in it comes with its |bg| (to |bg2|) as its
// colour and its |id| as its |text|, so the theme goes wherever a space's
// colours go.
export interface ThemeLook {
  id: string;
  name: string;
  bg: string;
  bg2?: string;
  on: string;
  dim: string;
  line: string;
  accent: string;
  mark?: string;  // what the theme's pattern is drawn in
  dark_text: boolean;
  heading_font: string;
}
export interface Theme {
  id: string;
  name: string;
  description: string;
  // Who made it, if they said so (LOAF-592).
  made_by?: string;
  // Its shapes (LOAF-593): one choice for each part of the interface.
  // Loafer's own are the pages' own style sheets; the others are in each
  // page's themes.css, one block a choice, and any go together.
  parts: {[part: string]: string};
  // |font| is empty for the one chosen in Settings, |heading_font| for |font|.
  values: {font: string, heading_font: string, text_size: string, corners: number, lines: number,
           shadow: number, shadow_kind: string, spacing: string, caps: boolean,
           pattern: string, number: boolean, icon: boolean, icon_lines: string};
  // None: each space has its own colours, as in Loafer's.
  looks: ThemeLook[];
}

// A page loads strings.m.js before its own script, so loadTimeData is filled by
// the time this module runs.
const themesFrom = (key: string): Theme[] =>
    loadTimeData.isInitialized() && loadTimeData.valueExists(key) ? loadTimeData.getValue(key) : [];
const BUILT_IN = themesFrom('loaferThemes');
// Every theme: Loafer's own first, the ones it came with, then the person's own
// (LOAF-592), which setOwnThemes() changes in place.
export const THEMES: Theme[] = [...BUILT_IN, ...themesFrom('loaferOwnThemes')];
// Made in Settings, from a file, or from another device.
export function isOwnTheme(theme: Theme): boolean {
  return !BUILT_IN.includes(theme);
}
// The fonts they can use (loafer_fonts.css), and how each is drawn.
interface ThemeFont {
  id: string;
  stack: string;
  text_scale: number;
  heading_scale: number;
  heading_weight: number;
  heading_italic: boolean;
}
const FONTS: ThemeFont[] =
    loadTimeData.isInitialized() && loadTimeData.valueExists('loaferThemeFonts') ?
    loadTimeData.getValue('loaferThemeFonts') : [];
const LOOKS = new Map<string, {theme: Theme, look: ThemeLook}>();
function indexLooks() {
  LOOKS.clear();
  for (const theme of THEMES) {
    for (const look of theme.looks) {
      LOOKS.set(look.id, {theme, look});
    }
  }
}
indexLooks();

export function themeById(id: string): Theme|undefined {
  return THEMES.find(t => t.id === id);
}

// The look a space's |text| names, if it names one.
export function themeLook(text: string): ThemeLook|undefined {
  return LOOKS.get(text)?.look;
}

// The look a space in |theme| that asks for |look| shows, or none, its own
// colours: loafer::ShownThemeLook().
export function shownThemeLook(theme: string, look: string): ThemeLook|undefined {
  const t = themeById(theme), looks = t?.looks || [];
  return looks.find(l => l.id === look) ||
      (t && !isOwnTheme(t) && look.startsWith(`${theme}-`) ? undefined : looks[0]);
}

// A space in a theme without looks keeps the colours picked for it, and its
// |text| is "<theme>:dark" or "<theme>:light" (loafer::OwnColorsText()), Auto
// worked out. Loafer's own is no theme in this: its spaces say "auto", "dark"
// or "light" alone.
export function ownColorsText(theme: string, color: string, color2: string, text: string): string {
  return `${theme}:${darkText(color, text, color2) ? 'dark' : 'light'}`;
}

// The theme a space's |text| names, by one of its looks or by itself.
export function themeOf(text: string): Theme|undefined {
  const colon = text.indexOf(':');
  return colon < 0 ? LOOKS.get(text)?.theme : themeById(text.slice(0, colon));
}

// "auto", "dark" or "light", whatever theme it is in.
const textMode = (text: string) => text.slice(text.indexOf(':') + 1);

// A theme's look on a space that keeps its own colours: loafer::LookOn().
function lookOn(theme: Theme, color: string, color2: string, text: string): ThemeLook {
  const dark_text = darkText(color, text, color2);
  const on = dark_text ? TEXT_DARK : TEXT_LIGHT, base = color2 ? mixHex(color, color2) : color;
  return {
    id: theme.id,
    name: '',
    bg: color,
    bg2: color2,
    on,
    dim: mixHexAt(base, on, .62),
    line: theme.values.lines > 2 ? on : mixHexAt(base, on, .32),
    accent: mixHexAt(base, on, .55),
    mark: `${on}14`,
    dark_text,
    heading_font: '',
  };
}

// The text that reads best on |accent|: loafer::ThemeOnAccent().
export function onAccent(accent: string): string {
  return ['#111111', '#ffffff'].find(c => contrast(c, accent) >= 4.5) || '#000000';
}

// What |theme| is made of, as data-parts names it: a choice for each part, and
// the values that change shapes rather than a number.
function partsOf(theme: Theme|undefined): string {
  if (!theme) {
    return '';
  }
  const {parts, values} = theme;
  return [
    ...Object.entries(parts).map(([part, choice]) => `${part}-${choice}`),
    values.spacing !== 'normal' ? `spacing-${values.spacing}` : '',
    values.shadow_kind === 'hard' && values.shadow > 0 ? 'shadow-hard' : '',
    values.caps ? 'caps-on' : '',
    values.number ? 'number-on' : '',
    values.icon ? '' : 'icon-off',
  ].filter(Boolean).join(' ');
}

function wearParts(el: Element, theme: Theme|undefined) {
  const worn = partsOf(theme);
  if (el.getAttribute('data-parts') !== worn) {
    el.setAttribute('data-parts', worn);
  }
}

// Whether |el| wears |choice|, such as "fields-lined".
export function wears(el: Element, choice: string): boolean {
  return (el.getAttribute('data-parts') || '').split(' ').includes(choice);
}

// All the text but names drawn large (LOAF-597), in whole or half pixels of a
// row's 13.
const TEXT_SIZES: {[size: string]: number} = {small: 12 / 13, large: 14 / 13};

// The shared values of loafer_tokens.css that |theme| sets in |look|, or with
// a space's own colours for none. The data has been through the strict reader
// (ParseTheme()): its numbers are numbers, its fonts from Loafer's own list.
function themeValues(theme: Theme, look: ThemeLook|undefined): SpaceVars {
  const {parts, values} = theme;
  const font = (id: string) => FONTS.find(f => f.id === id);
  const text = font(values.font);
  const heading = font(look?.heading_font || values.heading_font) || text;
  const out: SpaceVars = [
    ['--loafer-text-scale', `${+((text?.text_scale ?? 1) * (TEXT_SIZES[values.text_size] ?? 1)).toFixed(4)}`],
    ['--loafer-heading-style', heading?.heading_italic ? 'italic' : 'normal'],
    ['--loafer-heading-weight', `${heading?.heading_weight ?? 700}`],
    ['--loafer-heading-scale', `${heading?.heading_scale ?? 1}`],
    ['--loafer-corners', `${values.corners / 10}`],
    ['--loafer-line-width', `${values.lines}px`],
    ['--loafer-shadows', `${values.shadow / 100}`],
    // A code font's "!=" and "->" stay the letters a title has.
    ['font-variant-ligatures', 'no-contextual'],
  ];
  if (text) {
    // Over the chosen interface font, which the pages set on themselves.
    out.push(['--loafer-ui-font', `${text.stack} !important`]);
  }
  if (heading) {
    out.push(['--loafer-heading-font', heading.stack]);
  }
  if (values.icon_lines === 'thin') {
    out.push(['--loafer-icon-width', '1.1px']);
  }
  if (values.caps) {
    out.push(['--loafer-caps-scale', '.8']);
  }
  const chosen = parts['chosen'];
  if (chosen === 'accent') {
    out.push(['--loafer-chosen', 'var(--theme-accent)'],
             ['--loafer-chosen-text', 'var(--theme-on-accent)'],
             ['--loafer-chosen-dim', 'var(--theme-on-accent-dim)']);
  }
  if (chosen === 'accent' || chosen === 'bar') {
    out.push(['--loafer-marks', 'var(--theme-accent)'], ['--loafer-marks-width', '2px']);
  }
  const drop = Math.round(values.shadow / 100 * 7);
  if (values.shadow_kind === 'hard' && drop) {
    // A copy of the shape in the text's colour, down and to the right; what is
    // chosen has the theme's line round it as well.
    const hard = `${drop}px ${drop}px 0 var(--text)`;
    out.push(
        ['--loafer-hard', `${drop}px`],
        ['--loafer-chosen-shadow', `inset 0 0 0 var(--loafer-line-width) var(--line), ${hard}`],
        ...['menu', 'card', 'sheet', 'bar', 'drag', 'drag-small', 'flight'].map(
            name => [`--loafer-shadow-${name}`, hard] as [string, string]),
        ...['lift', 'lift-light', 'lift-white'].map(
            name => [`--loafer-shadow-${name}`, '0 0 transparent'] as [string, string]));
  } else if (values.shadow) {
    out.push(['--loafer-chosen-shadow', `0 1px 3px rgba(0, 0, 0, ${.6 * values.shadow / 100})`]);
  }
  return out;
}

// The values of every look, a class each. Written as the page loads and when
// the person's own themes change, so wearing one is a class and nothing is set
// again while two spaces blend; and a font is fetched only once something wears
// its look.
function themeRules(): string {
  const rules = THEMES.filter(theme => theme.id !== 'loafer').flatMap(theme =>
    (theme.looks.length ? theme.looks : [undefined]).map(look =>
      `.wears-${look?.id || theme.id} {` +
      themeValues(theme, look).map(([name, value]) => `${name}: ${value}`).join(';') + '}'));
  if (!rules.length) {
    return '';
  }
  // Loafer's look, or another of these, inside a page that wears one: none of
  // it comes through. :where(), so what they set themselves counts.
  return rules.join('\n') + `
    :where(.plain, .worn) {
      --loafer-text-scale: initial;
      --loafer-corners: initial;
      --loafer-shadows: initial;
      --loafer-caps-scale: initial;
      --loafer-chosen-shadow: initial;
      font-variant-ligatures: normal;
    }`;
}
const sheet = new CSSStyleSheet();
sheet.replaceSync(themeRules());
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

// The theme |text| names, on |el| and what is in it: its parts and spacing in
// data-parts, its values by its class. "plain" keeps a part in Loafer's look
// out of a themed page around it, and "worn" one in a theme out of another's.
const wearing = new WeakMap<Element, string>();
const texts = new WeakMap<Element, string>();
export function wearTheme(el: Element, text: string) {
  const theme = themeOf(text);
  texts.set(el, text);
  wearParts(el, theme || THEMES[0]);
  el.classList.toggle('plain', !theme);
  const worn = theme ? `wears-${text.replace(/:.*/, '')}` : '';
  const was = wearing.get(el) || '';
  if (was !== worn) {
    wearing.set(el, worn);
    if (was) {
      el.classList.remove(was);
    }
    if (worn) {
      el.classList.add(worn);
    }
  }
  el.classList.toggle('worn', !!worn);
  el.classList.toggle('patterned', !!theme && theme.values.pattern in PATTERNS);
}

// The person's own themes as they are now, all of them, as the browser sends
// them (OnThemes() in each page's mojom). What wears one is dressed again; its
// colours, which each page works out from its space's, are the page's to set.
export function setOwnThemes(json: string) {
  THEMES.splice(0, THEMES.length, ...BUILT_IN, ...JSON.parse(json) as Theme[]);
  indexLooks();
  sheet.replaceSync(themeRules());
  for (const el of document.querySelectorAll('[data-parts]')) {
    const text = texts.get(el);
    if (text !== undefined) {
      wearTheme(el, text);
    }
  }
}

// The patterns, drawn as PaintPattern() draws them in the window
// (space_pattern.cc): each a CSS image in one colour, and the size it repeats
// at, or none for one that repeats itself. In whole pixels of the screen, so no
// line is a pixel wider than the next.
export const onPixel = (px: number) => Math.round(px * devicePixelRatio) / devicePixelRatio;
const tileSize = (tile = 0) => tile ? `${whole(tile)} ${whole(tile)}` : 'auto';
const whole = (px: number) => `${onPixel(px) || 1 / devicePixelRatio}px`;
const PATTERNS: {[id: string]: {image: (c: string) => string, tile: number}} = {
  lines: {image: c => `repeating-linear-gradient(${c} 0 2px, transparent 2px 4px)`, tile: 0},
  // All but the square a pixel in from the top and the left.
  grid: {
    image: c => `conic-gradient(from 90deg at ${whole(1)} ${whole(1)}, transparent 0 90deg, ${c} 0)`,
    tile: 20,
  },
  dots: {image: c => `radial-gradient(${c} 1.6px, transparent 2px)`, tile: 14},
};

// Every pattern's marks on a space in |text|: "#rrggbbaa", by its name.
function marksOf(text: string): {[id: string]: string} {
  const theme = themeOf(text), pattern = theme?.values.pattern || '';
  if (!theme || !(pattern in PATTERNS)) {
    return {};
  }
  const look = LOOKS.get(text)?.look;
  const mark = look ? look.mark || '' : `${textMode(text) === 'dark' ? TEXT_DARK : TEXT_LIGHT}14`;
  return mark ? {[pattern]: mark.length === 7 ? `${mark}ff` : mark} : {};
}

// |t| of the way from one "#rrggbbaa" to another, either '' for see-through:
// premultiplied, as MixPatterns() has it.
function mixMarks(a: string, b: string, t: number): string {
  const share = (c: string, part: number) => c ? parseInt(c.slice(7), 16) / 255 * part : 0;
  const sa = share(a, 1 - t), sb = share(b, t), alpha = sa + sb;
  if (alpha <= 0) {
    return '';
  }
  return (a && b ? mixHexAt(a, b, sb / alpha) : (a || b).slice(0, 7)) +
      Math.round(255 * alpha).toString(16).padStart(2, '0');
}

// The pattern on the background of a space in the look |text| names, as CSS
// background layers to lay over its colour, or '' for none. |place| is where
// the window's own top left corner is, and |size| the window's. |at| of the
// way to a space in |to|, while they blend.
export function spacePattern(text: string, to = text, at = 0, place = '0 0', size = '100% 100%'): string {
  const a = marksOf(text), b = to === text ? a : marksOf(to);
  return Object.entries(PATTERNS).flatMap(([id, {image, tile}]) => {
    const mark = mixMarks(a[id] || '', b[id] || '', at);
    return mark ? [`${image(mark)} ${place} / ${tile ? `${whole(tile)} ${whole(tile)}` : `${size} no-repeat`}`] : [];
  }).join(', ');
}

// Whether a space shows dark text: its own choice, or Auto's.
export function darkText(color: string, text: string, color2: string): boolean {
  const look = themeLook(text);
  if (look) {
    return look.dark_text;
  }
  const mode = textMode(text);
  return mode === 'dark' || (mode !== 'light' && autoDarkText(color, color2));
}

// LOAF-356: a white glow can't show on a colour with no room left to get
// whiter -- every channel at 240 or more, on either end of a gradient
// (brightness is the wrong test: a lemon yellow is bright, its blue has
// room). There the field and hover are a faint dark tint, and the pill a
// white card lifted by a shadow, as Zen draws its selected tab.
function nearWhite(hex: string): boolean {
  const h = hex.replace('#', '');
  return h.length === 6 && [0, 2, 4].every(i => parseInt(h.slice(i, i + 2), 16) >= 240);
}

// The CSS variables every page sets for a space. |text| is the space's
// sidebar text (LOAF-73): "light" or "dark" forces it, "auto" picks whichever
// reads on the colour. |color2| is a gradient's other end; the shades are
// made from the midpoint.
export function spaceShades(color: string, text = 'auto', color2 = ''): SpaceVars {
  const base = color2 ? mixHex(color, color2) : color;
  const look = themeLook(text);
  if (look) {
    return themeShades(look.bg2 ? base : color, look);
  }
  const theme = themeOf(text);
  return ownShades(color, text, color2, theme && lookOn(theme, color, color2, text));
}

// A space's own colours; |own|, those of a theme that has no looks.
function ownShades(color: string, text: string, color2: string, own: ThemeLook|undefined): SpaceVars {
  const base = color2 ? mixHex(color, color2) : color;
  // `light` is about the colour: a light colour takes dark text.
  const light = darkText(color, text, color2);
  const white = nearWhite(color) || (!!color2 && nearWhite(color2));
  const on = light ? TEXT_DARK : TEXT_LIGHT;
  return [
    ['--accent', base],
    ['--navy', base],
    ['--on', on],
    ['--text', on],
    ['--text-dim', `color-mix(in srgb, ${on} 62%, transparent)`],
    // Zen's surfaces (LOAF-76): white laid over the colour, strong on a
    // light space and faint on a dark one -- the active row is a soft pill,
    // the search bar a field -- rather than the colour pushed towards black
    // or white.
    ['--pill', white ? '#ffffff' : light ? 'rgba(255, 255, 255, .72)' : 'rgba(255, 255, 255, .16)'],
    ['--field', white ? 'rgba(14, 22, 33, .06)' : light ? 'rgba(255, 255, 255, .34)' : 'rgba(255, 255, 255, .08)'],
    ['--hover', white ? 'rgba(14, 22, 33, .05)' : light ? 'rgba(255, 255, 255, .26)' : 'rgba(255, 255, 255, .07)'],
    ['--line', own ? own.line : light ? 'rgba(0, 0, 0, .14)' : 'rgba(255, 255, 255, .14)'],
    ['--lift', white ? 'var(--loafer-shadow-lift-white)' :
               light ? 'var(--loafer-shadow-lift-light)' : 'var(--loafer-shadow-lift)'],
    // "Not secure" in the search bar and the site-controls panel: amber, dark
    // on a light space and light on a dark one.
    ['--warn', light ? '#8a4310' : '#ffd8a8'],
    ...accentShades(own ? own.accent : ''),
    own ? paper(light) : ['--theme-paper', ''],
  ];
}

// A theme's accent, and the text and quiet text on it; none, in Loafer's own
// look. For the popups too, which are only told the accent.
export function accentShades(accent: string): SpaceVars {
  const on = accent && onAccent(accent);
  let dim = on;
  for (let part = .72; accent && part < 1; part += .04) {
    dim = mixHexAt(accent, on, part);
    if (contrast(dim, accent) >= 4.5) {
      break;
    }
    dim = on;
  }
  return [['--theme-accent', accent], ['--theme-on-accent', on], ['--theme-on-accent-dim', dim]];
}

// A space's profile beside its name (LOAF-608), in the profile's |color| and in
// the theme's, for the page's style sheet to choose from: each with the text on
// it, and as a line or a letter straight on the space, moved towards the
// space's text as far as it takes to be seen there. |shade| is one of the
// space's shades by name; |colors| its colour, or a gradient's two.
export function profileShades(color: string, parts: Theme['parts'], colors: string[],
                              shade: (name: string) => string): SpaceVars {
  const accent = shade('--theme-accent');
  // In a banner it's on the accent, or on the text's colour where a theme has
  // none; and the theme's colour is then the text there.
  const banner = parts['names'] === 'banner';
  const under = banner ? [accent || shade('--on')] : colors;
  const text = !banner ? shade('--text') : accent ? shade('--theme-on-accent') : shade('--navy');
  return ([['own', color], ['theme', banner || !accent ? text : accent]] as Array<[string, string]>)
      .flatMap(([name, fill]) => {
        let line = fill;
        for (let i = 0; i < 20 && under.some(c => contrast(line, c) < 3.6); i++) {
          line = mixHexAt(line, text, .12);
        }
        return [
          [`--profile-${name}`, fill],
          [`--profile-${name}-ink`, contrast('#ffffff', fill) >= 3 ? '#ffffff' : '#111111'],
          [`--profile-${name}-line`, line],
        ] as SpaceVars;
      });
}

// "Not secure", in amber or brown: darker where the usual brown is hard to read
// on the look.
function warning({bg, bg2, dark_text}: ThemeLook): string {
  const browns = ['#8a4310', '#6b3208', '#4a2204'];
  const reads = (c: string) => [bg, bg2 || bg].every(under => contrast(c, under) >= 4.5);
  return !dark_text ? '#ffd8a8' : browns.find(reads) || browns[2]!;
}

// Behind a boxed field that stands on a hard shadow.
const paper = (dark_text: boolean): [string, string] => ['--theme-paper', dark_text ? '#ffffff' : '#000000'];

// A theme's look (PaletteOf() in loafer_space_color_mixer.cc): its text's
// colour laid thinly over the space, and its shadows, if it has any. What is
// chosen is the look the other way round, which its style sheets do. |color| is
// the look's own, but while two spaces blend.
function themeShades(color: string, look: ThemeLook): SpaceVars {
  const {on, dim, line, accent, dark_text} = look;
  return [
    ['--accent', color],
    ['--navy', color],
    ['--on', on],
    ['--text', on],
    ['--text-dim', dim],
    ['--pill', `color-mix(in srgb, ${on} 16%, transparent)`],
    ['--field', `color-mix(in srgb, ${on} 6%, transparent)`],
    ['--hover', `color-mix(in srgb, ${on} 9%, transparent)`],
    ['--line', line],
    ['--lift', dark_text ? 'var(--loafer-shadow-lift-light)' : 'var(--loafer-shadow-lift)'],
    ['--warn', warning(look)],
    ...accentShades(accent),
    paper(dark_text),
  ];
}

// The colour a theme without looks is shown on where one is picked.
const SAMPLE = {color: '#1e2b4a', color2: '', text: 'light'};

// Dresses |el|, a small preview, in |theme|, in |look| or its first, or on
// |space|'s colours for a theme without any: colours, shapes, background and
// names' face, whatever the page is in. The theme needn't be one of THEMES --
// one being made is only an object in a file's shape, which CheckTheme() has
// read -- and |el| can be dressed again as it changes.
const dressed = new WeakMap<HTMLElement, string[]>();
export function dressSample(el: HTMLElement, theme: Theme, look: ThemeLook|undefined = theme.looks[0],
                            space = SAMPLE) {
  const known = THEMES.includes(theme) && (!look || theme.looks.includes(look));
  const color = look?.bg || space.color, color2 = look ? look.bg2 || '' : space.color2;
  const own = look || lookOn(theme, color, color2, space.text);
  const text = look?.id || (theme.id === 'loafer' ? space.text : ownColorsText(theme.id, color, color2, space.text));
  for (const name of dressed.get(el) || []) {
    el.style.removeProperty(name);
  }
  wearTheme(el, known ? text : '');
  const root = document.documentElement.style;
  // A themed page has its fonts over the chosen one, which this would take.
  const vars: SpaceVars = [
    ['--loafer-ui-font', root.getPropertyValue('--loafer-ui-font') || 'initial'],
    ...(known ? spaceShades(color, text, color2) :
        look ? themeShades(color2 ? mixHex(color, color2) : color, own) :
        ownShades(color, space.text, color2, own)),
  ];
  if (!known) {
    texts.delete(el);
    wearParts(el, theme);
    el.classList.remove('plain');
    el.classList.add('worn');
    vars.push(...themeValues(theme, look));
  }
  for (const [name, value] of vars) {
    const bare = value.replace(' !important', '');
    el.style.setProperty(name, bare, bare === value ? '' : 'important');
  }
  dressed.set(el, vars.map(([name]) => name));
  el.style.color = 'var(--text)';
  const pattern = PATTERNS[theme.values.pattern];
  const marks = pattern ? `${pattern.image(own.mark || `${own.on}14`)} 0 0 / ${tileSize(pattern.tile)}, ` : '';
  el.style.background = marks +
      (color2 ? `linear-gradient(165deg, ${color}, ${color2})` : color);
}

// A small drawing of a sidebar, for a theme's card (loafer_theme_pic.css);
// dressSample() dresses it.
export function themePicture(): HTMLElement {
  const pic = document.createElement('span');
  pic.className = 'theme-pic';
  pic.setAttribute('aria-hidden', 'true');
  for (const [cls, text] of [['pic-field', ''], ['pic-name', 'Personal'],
                             ['pic-row', 'Wikipedia'], ['pic-on', 'Example page']]) {
    const part = document.createElement('span');
    part.className = cls!;
    part.textContent = text!;
    pic.append(part);
  }
  return pic;
}

// A theme's looks as dots, a look's background and accent in each; without
// looks, a few of the colours a space can have.
export function themeDots(theme: Theme): HTMLElement {
  const dots = document.createElement('span');
  dots.className = 'theme-dots';
  dots.setAttribute('aria-hidden', 'true');
  const paints = theme.looks.length ?
      theme.looks.map(l => `linear-gradient(135deg, ${l.bg} 50%, ${l.accent} 50%)`) :
      ['#1e2b4a', '#7a3b52', '#dbe6c9'];
  for (const paint of paints) {
    const dot = document.createElement('span');
    dot.style.background = paint;
    dots.append(dot);
  }
  return dots;
}

// The same for a page that paints the space itself, Settings and history:
// plus --window, the window's own paint (a gradient's two ends at 165
// degrees, as the browser paints a window), and --pattern, what a theme lays
// over that, repeating at --pattern-size: only where .patterned says there is
// one.
export function spaceVars(color: string, text = 'auto', color2 = ''): SpaceVars {
  const [id, mark] = Object.entries(marksOf(text))[0] || ['', ''];
  const pattern = PATTERNS[id];
  return [['--window', color2 ? `linear-gradient(165deg, ${color}, ${color2})` : color],
          ['--pattern', pattern ? pattern.image(mark) : 'none'],
          ['--pattern-size', tileSize(pattern?.tile)],
          ...spaceShades(color, text, color2)];
}
