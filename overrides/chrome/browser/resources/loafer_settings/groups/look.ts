// Look and feel (LOAF-191): Loafer's own settings for its window, sidebar,
// tabs and pages -- some only on keys until now, some only in the space
// sheet (still there too: the same settings), two with no switch anywhere
// before.
import {handler} from '../browser_proxy.js';
import {setBool, watchPrefs} from '../loafer_prefs.js';
import type {LoaferPrefs} from '../loafer_settings.mojom-webui.js';
import {card, el, heading, note, radios, row, segmented, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';
import {sendWithPromise} from '../chromium_handlers.js';
import type {Toggle} from '../rows.js';
import {dressSample, isOwnTheme, spaceVars, themeById, themeDots, themePicture, THEMES} from '//resources/js/loafer_space_colors.js';
import {editWindowLook} from '../window_look.js';
import {madeBy, ownThemeButtons, themeMaker} from './themes.js';
import type {WindowLook} from '../window_look.js';
import type {Theme} from '//resources/js/loafer_space_colors.js';

const ARCHIVE_CHOICES: Array<[number, string]> = [
  [0, 'Never'], [6, '6 hours'], [12, '12 hours'], [24, 'A day'], [72, '3 days'],
];

// The interface font (LOAF-326): ids as loafer::shell::kUiFonts has them,
// each row drawn in its own face so the choice is seen, not read.
const UI_FONTS: Array<{value: string, label: string, sub: string, family: string}> = [
  {value: 'open-sans', label: 'Open Sans', family: "'Open Sans'",
   sub: 'Loafer\'s font: open and easy to read at small sizes.'},
  {value: 'system', label: 'System font', family: 'system-ui',
   sub: 'Whatever your desktop uses, so Loafer looks like your other apps.'},
  {value: 'inter', label: 'Inter', family: "'Inter'",
   sub: 'Neutral and modern, close to the Mac\'s own font.'},
  {value: 'atkinson-next', label: 'Atkinson Hyperlegible', family: "'Atkinson Hyperlegible Next'",
   sub: 'Made to be easy to read: every letter clearly different from the next.'},
  {value: 'nunito', label: 'Nunito', family: "'Nunito'",
   sub: 'Rounded and friendly.'},
  {value: 'source-sans-3', label: 'Source Sans 3', family: "'Source Sans 3'",
   sub: 'Like Open Sans, a little more compact.'},
];

// Loafer's themes (LOAF-589), as loafer::shell::SetTheme takes them, each
// with a small drawing of a sidebar in its first look, by the same data and
// parts as the sidebar's own (loafer_theme_pic.css), and its looks as dots:
// Loafer's are a few of the colours a space can have.
function themeCards() {
  // One choice, in two cards: those Loafer came with, and the person's own
  // (LOAF-592), drawn again as those change.
  const box = el('div', 'theme-choice');
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', 'Theme');
  const maker = themeMaker();
  let chosen = '', ownFont = '';
  let cards = radios<string>('theme', [], () => {});
  const show = () => {
    cards.set(chosen);
    for (const pic of box.querySelectorAll<HTMLElement>('.theme-pic')) {
      pic.style.setProperty('--loafer-ui-font', ownFont);
    }
  };
  const draw = () => {
    cards = radios<string>(
        'theme', THEMES.map(t => ({value: t.id, label: t.name, sub: isOwnTheme(t) ? madeBy(t) : t.description})),
        theme => handler.setTheme(theme));
    const builtIn = card(), own = card();
    cards.rows.forEach((r, i) => {
      const theme = THEMES[i]!;
      drawThemeCard(r, theme);
      if (isOwnTheme(theme)) {
        const cell = el('div', 'own-theme');
        cell.append(r, ownThemeButtons(theme, maker.say));
        own.append(cell);
      } else {
        builtIn.append(r);
      }
    });
    builtIn.classList.add('themes');
    own.classList.add('themes');
    box.replaceChildren(builtIn, ...own.childElementCount ? [heading('Your themes'), own] : []);
    maker.update();
    show();
  };
  draw();
  window.addEventListener('loafer-themes', draw);
  return {
    el: box,
    maker: maker.el,
    // |font|: the chosen one, which the themes without their own have.
    set: (theme: string, font: string) => {
      chosen = theme;
      ownFont = font;
      show();
    },
  };
}

function drawThemeCard(r: HTMLElement, theme: Theme) {
  const {looks} = theme;
  const pic = themePicture();
  dressSample(pic, theme);
  r.prepend(pic);
  r.appendChild(themeDots(theme));
  r.dataset['search'] += ' theme look appearance style skin ' +
      looks.map(l => l.name.toLowerCase()).join(' ');
}

export function buildLook(): HTMLElement {
  const page = el('div');
  const toggles = new Map<keyof LoaferPrefs, Toggle>();
  // Shown the other way round: the pref says hidden, the switch shows.
  const inverse = new Set<keyof LoaferPrefs>(['sidebarHidden']);
  const sw = (key: keyof LoaferPrefs, label: string, sub: string, keywords = '') => {
    const {row: r, toggle: t} = toggleRow(
        {id: `pref-${key}`, label, sub, keywords},
        on => setBool(key, inverse.has(key) ? !on : on));
    toggles.set(key, t);
    return r;
  };

  // The coloured margin around the page (LOAF-250), applied as it's dragged.
  const margin = el('input', 'range');
  margin.type = 'range';
  margin.id = 'content-margin';
  margin.min = '4';
  margin.max = '24';
  margin.step = '2';
  margin.setAttribute('aria-label', 'Space around the page, in pixels');
  const marginValue = el('span', 'range-value');
  marginValue.id = 'content-margin-value';
  margin.addEventListener('input', () => {
    marginValue.textContent = `${margin.value} px`;
    handler.setContentMargin(Number(margin.value));
  });
  const marginControl = el('div', 'range-control');
  marginControl.append(margin, marginValue);
  const marginRow = row({label: 'Space around the page', id: 'content-margin-row',
                         sub: 'The window\'s colour around the page, and between a split\'s halves.',
                         keywords: 'margin padding border frame thickness gap space around',
                         control: marginControl});
  marginRow.classList.add('wide');

  // One choice for every space (LOAF-597): by theme, everything under those
  // buttons moved with each switch between two.
  const topButtons = segmented<string>('top-buttons', [['two', 'Two lines'], ['one', 'One line']],
                                       lines => setBool('topOneLine', lines === 'one'));
  topButtons.el.setAttribute('aria-label', 'Top buttons');
  const topRow = row({label: 'Top buttons', control: topButtons.el, id: 'top-buttons-row',
                      sub: 'The menu, back and reload: under the window buttons, or beside them. The same in every space, whatever its theme.',
                      keywords: 'toolbar menu back forward reload one line two lines row compact'});

  const theme = themeCards();
  page.append(
      heading('Theme'),
      theme.el,
      theme.maker,
      note('The dots are a theme\'s looks. Each space picks its own look, and can have its own theme: click its name in the sidebar. Private windows stay black.'));

  page.append(
      heading('Window'),
      card(
          sw('sidebarHidden', 'Show the sidebar',
             'In this window; new windows open the same way. Hidden, it slides out when the pointer rests on the window\'s left edge. Ctrl+S shows and hides it.',
             'hide collapse peek'),
          marginRow,
          topRow));

  const archive = segmented<number>('archive-hours', ARCHIVE_CHOICES,
                                    hours => handler.setArchiveHours(hours));
  const archiveRow = row({label: 'Archive tabs after', keywords: 'auto-archive close old tabs clear',
                          sub: 'Tabs not used for this long close by themselves. Pinned tabs never do.',
                          control: archive.el, id: 'archive-row'});
  archiveRow.classList.add('wide');
  // A character the face doesn't have is drawn in the system font, so any
  // language still shows.
  const font = radios<string>('ui-font', UI_FONTS, id => handler.setUiFont(id));
  font.rows.forEach((r, i) => {
    r.style.fontFamily = `${UI_FONTS[i]!.family}, system-ui, sans-serif`;
    r.dataset['search'] += ' font typeface text letters';
  });
  // A theme can have its own, as Oxford (LOAF-589); the choice is for spaces in Loafer's look.
  const fontNote = note('');
  let everywhereId = '';
  const noteFont = () => {
    const everywhere = themeById(everywhereId);
    fontNote.textContent = everywhere?.values.font ?
        `${everywhere.name} has its own font. This choice shows with other themes.` :
        'The font Loafer\'s sidebar, Settings, command bar and pages are drawn in. Web pages keep their own.';
  };
  window.addEventListener('loafer-themes', noteFont);
  page.append(heading('Text'), card(...font.rows), fontNote);

  page.append(
      heading('Tabs'),
      card(
          sw('newTabOpensCommandBar', 'New tab opens the command bar',
             'The tab is made once you choose where to go, so a window never fills with empty tabs.',
             'ctrl+t'),
          sw('keepWindowOnLastTabClose', 'Keep the window when its last tab closes',
             'Closing the last tab leaves the empty window instead of quitting Loafer.',
             'quit close'),
          archiveRow));

  // Links from other apps (LOAF-504), as Arc's Little Arc.
  page.append(
      heading('Links from other apps'),
      card(
          sw('linkWindow', 'Open links from other apps in a small window',
             'A link you click in another app opens in a small window of its own. Open it in a space from there, or close it.',
             'little arc popup external default browser')));

  // Pages' light or dark mode (LOAF-269): what sites see as
  // prefers-color-scheme. Loafer's own colours stay the spaces'.
  const scheme = segmented<number>('page-color-scheme', [[0, 'Like the desktop'], [1, 'Light'], [2, 'Dark']],
                                   s => handler.setPageColorScheme(s));
  const schemeRow = row({label: 'Light or dark pages', control: scheme.el, id: 'page-color-scheme-row',
                         sub: 'Sites that offer both show the one you choose. Loafer\'s own colours come from your spaces.',
                         keywords: 'dark mode light mode theme color scheme prefers-color-scheme night'});
  schemeRow.classList.add('wide');
  page.append(
      heading('Pages'),
      card(
          schemeRow,
          sw('middleClickAutoscroll', 'Scroll by pressing the mouse wheel',
             'Press the wheel on a page, then move the pointer to scroll that way.',
             'autoscroll middle click'),
          sw('pipOnTabSwitch', 'Pop out playing videos when you switch tabs',
             'A video that\'s playing goes on in a small window on top when you switch to another tab or space, and comes back when you return.',
             'picture in picture pip'),
          sw('pipWhenCovered', 'Also pop out when Loafer is minimised',
             'The same when you minimise the window or it goes out of sight, with the switch above on.',
             'picture in picture pip')));

  page.append(heading('Text and zoom'), textAndZoomCard());

  // Accessibility (LOAF-269): Chromium's own switches, through its prefs.
  // "Show confirmations" is settings.toast.alert_level: 0 every toast, 1
  // only those with something to click -- off hides "Link copied" too.
  const a11y = (id: string, key: string, label: string, sub: string, keywords: string,
                toPref: (on: boolean) => unknown = on => on,
                fromPref: (v: unknown) => boolean = v => Boolean(v)) => {
    const {row: r, toggle: t} = toggleRow({id, label, sub, keywords}, on => setPref(key, toPref(on)));
    watchPref(key, p => {
      t.set(fromPref(p.value));
      t.el.disabled = isLocked(p);
    });
    return r;
  };
  page.append(
      heading('Accessibility'),
      card(
          a11y('a11y-focus', 'settings.a11y.focus_highlight', 'Highlight what has focus',
               'A ring round the link, button or field the keyboard is on, briefly when it moves.',
               'accessibility focus highlight ring keyboard outline'),
          a11y('a11y-caret', 'settings.a11y.caretbrowsing.enabled', 'Move through pages with a text cursor',
               'Use the arrow keys to move a cursor through a page\'s text and select it. F7 turns it on and off.',
               'accessibility caret browsing cursor keyboard f7 text'),
          a11y('a11y-swipe', 'settings.a11y.overscroll_history_navigation', 'Swipe to go back and forward',
               'Swipe sideways with two fingers on the touchpad to go back or forward a page.',
               'accessibility swipe gesture touchpad back forward overscroll navigation'),
          a11y('a11y-toasts', 'settings.toast.alert_level', 'Show confirmations',
               'Short messages such as "Link copied". Ones with a button, such as Undo, always show.',
               'accessibility toast confirmation link copied message notice',
               on => on ? 0 : 1, v => Number(v) === 0)));

  // A breakout window's look (LOAF-127), changed here too (LOAF-276): the
  // row opens the space sheet's colour editor as a popup.
  const swatch = el('span', 'swatch');
  swatch.id = 'breakout-swatch';
  let breakout: WindowLook = {color: '', color2: '', text: 'auto'};
  const lookRow = row({label: 'Colour of a new window', control: swatch, id: 'breakout-look-row',
                       sub: 'A tab dragged out of the sidebar opens in a window of its own, in this colour. Click to change it.',
                       keywords: 'breakout tear out new window colour color',
                       onClick: async () => {
                         const look = await editWindowLook(breakout);
                         if (look) {
                           handler.setBreakoutLook(look);
                         }
                       }});
  page.append(
      heading('Windows dragged out'),
      card(lookRow),
      note('Every space has its own colour, set from its name in the sidebar.'));

  watchPrefs(prefs => {
    for (const [key, t] of toggles) {
      const value = Boolean(prefs[key]);
      t.set(inverse.has(key) ? !value : value);
    }
    archive.set(ARCHIVE_CHOICES.some(([h]) => h === prefs.archiveHours) ? prefs.archiveHours : 0);
    scheme.set(prefs.pageColorScheme);
    // Not while it's being dragged: the page's own value leads then.
    if (document.activeElement !== margin) {
      margin.value = String(prefs.contentMargin);
    }
    marginValue.textContent = `${prefs.contentMargin} px`;
    topButtons.set(prefs.topOneLine ? 'one' : 'two');
    font.set(prefs.uiFont);
    theme.set(prefs.theme, prefs.uiFontStack);
    everywhereId = prefs.theme;
    noteFont();
    const look = prefs.breakoutLook;
    breakout = {color: look.color, color2: look.color2, text: look.text};
    const vars = new Map(spaceVars(look.color, look.text, look.color2));
    swatch.style.background = vars.get('--window')!;
  });
  return page;
}

// Text and zoom (LOAF-270): pages' font size, smallest size, fonts and
// default zoom -- Chromium's prefs through settingsPrivate, the system's
// fonts from Chromium's FontHandler, the zoom through settingsPrivate's own
// call, as Chromium's appearance page does.
const FONT_SIZES: Array<[number, string]> = [
  [9, 'Very small'], [12, 'Small'], [16, 'Medium'], [20, 'Large'], [24, 'Very large'],
];
const MIN_SIZES: Array<[number, string]> = [[0, 'None'], [9, '9 px'], [12, '12 px'], [16, '16 px'], [20, '20 px']];
// Chromium's own presets (zoom::GetPresetZoomFactors).
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
// Chromium's fixed-width font follows the standard one, 3 px smaller.
const FIXED_DIFFERENCE = 3;
const FONTS: Array<[string, string]> = [
  ['standard', 'Standard font'], ['serif', 'Serif font'],
  ['sansserif', 'Sans-serif font'], ['fixed', 'Fixed-width font'],
];

function select(id: string, label: string): HTMLSelectElement {
  const s = el('select', 'select');
  s.id = id;
  s.setAttribute('aria-label', label);
  return s;
}

function textAndZoomCard(): HTMLElement {
  const size = segmented<number>('font-size', FONT_SIZES, v => {
    setPref('webkit.webprefs.default_font_size', v);
    setPref('webkit.webprefs.default_fixed_font_size', v - FIXED_DIFFERENCE);
  });
  const sizeRow = row({label: 'Text size', control: size.el, id: 'font-size-row',
                       sub: 'For pages that don\'t set their own.',
                       keywords: 'font size text larger smaller'});
  sizeRow.classList.add('wide');
  const min = segmented<number>('font-minimum', MIN_SIZES, v => setPref('webkit.webprefs.minimum_font_size', v));
  const minRow = row({label: 'Smallest text', control: min.el, id: 'font-minimum-row',
                      sub: 'No page\'s text is drawn smaller than this.',
                      keywords: 'minimum font size smallest text readable'});
  minRow.classList.add('wide');

  const zoom = select('page-zoom', 'Default page zoom');
  for (const z of ZOOMS) {
    const o = el('option', '', `${Math.round(z * 100)}%`);
    o.value = String(z);
    zoom.append(o);
  }
  zoom.addEventListener('change', () => chrome.settingsPrivate.setDefaultZoom(Number(zoom.value)));
  chrome.settingsPrivate.getDefaultZoom().then(z => {
    const nearest = ZOOMS.reduce((a, b) => Math.abs(b - z) < Math.abs(a - z) ? b : a);
    zoom.value = String(nearest);
  });
  const zoomRow = row({label: 'Page zoom', control: zoom, id: 'page-zoom-row',
                       sub: 'How big pages are unless you zoom one yourself.',
                       keywords: 'zoom default page size bigger smaller percent'});

  const fontRows: HTMLElement[] = [];
  const pickers = new Map<string, HTMLSelectElement>();
  for (const [kind, label] of FONTS) {
    const s = select(`font-${kind}`, label);
    const key = `webkit.webprefs.fonts.${kind}.Zyyy`;
    s.addEventListener('change', () => setPref(key, s.value));
    pickers.set(kind, s);
    fontRows.push(row({label, control: s, id: `font-${kind}-row`, keywords: 'font family typeface'}));
  }
  sendWithPromise<{fontList: Array<[string, string, string]>}>('fetchFontsData').then(({fontList}) => {
    for (const [kind, s] of pickers) {
      const key = `webkit.webprefs.fonts.${kind}.Zyyy`;
      s.replaceChildren(...fontList.map(([value, name]) => {
        const o = el('option', '', name);
        o.value = value;
        return o;
      }));
      watchPref(key, p => {
        const value = String(p.value || '');
        // A font the system doesn't list still shows as what's set.
        if (value && ![...s.options].some(o => o.value === value)) {
          const o = el('option', '', value);
          o.value = value;
          s.prepend(o);
        }
        s.value = value;
        s.disabled = isLocked(p);
      });
    }
  });

  watchPref('webkit.webprefs.default_font_size', p => size.set(Number(p.value)));
  watchPref('webkit.webprefs.minimum_font_size', p => min.set(Number(p.value)));
  return card(sizeRow, minRow, zoomRow, ...fontRows);
}
