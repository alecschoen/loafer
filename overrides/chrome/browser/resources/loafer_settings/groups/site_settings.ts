// Site settings (LOAF-271): what sites may use, for every site -- each
// permission's default and the sites allowed or blocked -- through Chromium's
// SiteSettingsHandler, as Chromium's page reaches it. The site-controls panel
// stays for the site in front; this is the whole list.
//
// Only types from CATEGORIES are ever sent: Chromium's handler CHECKs on a
// type it doesn't know, and on one that isn't a content setting.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, confirmDialog, el, heading, icon, note, radios, row, segmented, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';
import {revokedBlock} from './revoked.js';

interface Category {
  type: string;
  label: string;
  sub: string;
  // The default's two choices, [value, label]; none: only the lists.
  choices?: Array<[string, string]>;
  // Sites can't be added by hand (Chromium's read-only lists): they're
  // allowed or blocked when they ask.
  readOnly?: boolean;
  // Under More.
  more?: boolean;
  // How sites ask (notifications, location): Chromium's generated pref,
  // standard or quieter.
  promptPref?: string;
  // The devices a site was given, Chromium's chooser data for the type.
  chooser?: string;
  // Not a permission: listed under Content, not in a site's permissions.
  content?: boolean;
  // Third-party cookies: cookies exceptions for any site ('*') embedded on
  // the one listed, apart from Privacy's kept sites (the site's own
  // cookies, its pattern first).
  thirdParty?: boolean;
}

const ASK: Array<[string, string]> = [['ask', 'Sites can ask'], ['block', 'Don\'t allow']];
const ALLOW: Array<[string, string]> = [['allow', 'Allowed'], ['block', 'Blocked']];

const CATEGORIES: Category[] = [
  {type: 'location', label: 'Location', sub: 'Where you are, for maps and nearby results.',
   choices: ASK, readOnly: true, promptPref: 'generated.geolocation'},
  {type: 'media-stream-camera', label: 'Camera', sub: 'For calls and video.', choices: ASK, readOnly: true},
  {type: 'media-stream-mic', label: 'Microphone', sub: 'For calls and voice.', choices: ASK, readOnly: true},
  {type: 'notifications', label: 'Notifications', sub: 'Messages from sites, even when they\'re not open.',
   choices: ASK, promptPref: 'generated.notification'},
  {type: 'popups', label: 'Pop-ups and redirects', sub: 'New windows and pages a site opens by itself.', choices: ALLOW},
  {type: 'javascript', label: 'JavaScript', sub: 'Most sites need it to work.', choices: ALLOW},
  {type: 'sound', label: 'Sound', sub: 'Blocked, a site\'s tabs are muted.', choices: ALLOW},
  {type: 'multiple-automatic-downloads', label: 'Automatic downloads',
   sub: 'Several files downloaded at once, without asking each time.', choices: ASK},
  {type: 'clipboard', label: 'Clipboard', sub: 'Reading what you copied.', choices: ASK},
  {type: 'storage-access', label: 'Embedded content',
   sub: 'Content from another site, embedded in a page, using what that site stored.', choices: ASK},
  {type: 'images', label: 'Images', sub: 'Pictures on pages.', choices: ALLOW, more: true},
  {type: 'background-sync', label: 'Background sync',
   sub: 'Finishing a send or an upload after you leave the site.', choices: ALLOW, more: true},
  {type: 'sensors', label: 'Motion sensors', sub: 'Your device\'s motion and light sensors.',
   choices: ALLOW, readOnly: true, more: true},
  {type: 'midi-sysex', label: 'MIDI devices', sub: 'Controlling and reprogramming music devices.',
   choices: ASK, readOnly: true, more: true},
  {type: 'usb-devices', label: 'USB devices', sub: 'Connecting to USB devices.', choices: ASK, readOnly: true, more: true,
   chooser: 'usb-devices-data'},
  {type: 'serial-ports', label: 'Serial ports', sub: 'Connecting to serial ports.', choices: ASK, readOnly: true, more: true,
   chooser: 'serial-ports-data'},
  {type: 'hid-devices', label: 'HID devices', sub: 'Keyboards, game pads and the like, used directly.',
   choices: ASK, readOnly: true, more: true, chooser: 'hid-devices-data'},
  {type: 'file-system-write', label: 'File editing', sub: 'Editing files and folders on your device.',
   choices: ASK, readOnly: true, more: true},
  {type: 'idle-detection', label: 'Your device use', sub: 'Knowing when you\'re actively using your device.',
   choices: ASK, more: true},
  {type: 'window-management', label: 'Window management', sub: 'Opening and placing windows on your screens.',
   choices: ASK, more: true},
  {type: 'local-fonts', label: 'Fonts', sub: 'Using the fonts on your device.', choices: ASK, more: true},
  {type: 'auto-picture-in-picture', label: 'Automatic picture-in-picture',
   sub: 'A video popping out by itself when you switch away.', choices: ALLOW, more: true},
  {type: 'captured-surface-control', label: 'Scrolling and zooming shared tabs',
   sub: 'A call controlling the tab you share in it.', choices: ASK, more: true},
  {type: 'local-network', label: 'Local network', sub: 'Reaching devices on your network.', choices: ASK, more: true},
  {type: 'loopback-network', label: 'Apps on your device', sub: 'Reaching services running on this computer.',
   choices: ASK, more: true},
  {type: 'mixed-script', label: 'Insecure content',
   sub: 'Blocked on secure pages by default. Allow it for a site here.', more: true},
  {type: 'javascript-optimizer', label: 'JavaScript optimiser',
   sub: 'Faster JavaScript; off, a site runs it more safely but slower.', more: true},
  {type: 'cookies', label: 'Third-party cookies',
   sub: 'Cookies of the sites embedded in a page: allowed or blocked for the page\'s site.',
   content: true, thirdParty: true},
];
const BY_TYPE = new Map(CATEGORIES.map(c => [c.type, c]));

// The JavaScript optimiser's default is Chromium's generated pref:
// 0 blocked, 1 allowed, 2 blocked for unfamiliar sites.
const JS_OPTIMIZER = 'generated.javascript_optimizer';

interface RawSiteException {
  type: string;
  origin: string;
  embeddingOrigin: string;
  displayName: string;
  setting: string;
  source: string;
  incognito: boolean;
  isEmbargoed: boolean;
}

interface ChooserException {
  chooserType: string;
  displayName: string;
  object: Record<string, unknown>;
  sites: Array<{origin: string, displayName: string, source: string, incognito: boolean}>;
}

interface ZoomLevel {
  hostOrSpec: string;
  displayName: string;
  zoom: string;
}

interface ProtocolHandler {
  protocol: string;
  spec: string;
  host: string;
  is_default?: boolean;
  app_name?: string;
}

interface ProtocolHandlers {
  protocol: string;
  protocol_display_name: string;
  handlers: ProtocolHandler[];
}

// profile.cookie_controls_mode, as Chromium numbers it (privacy.ts'
// COOKIES_*): 0 allowed, 1 blocked, 2 blocked in private windows (LOAF-277).
const COOKIE_MODES = ['Allowed', 'Blocked', 'Blocked in private windows'];

// Another group of the Settings window (settings.ts listens).
export function goTo(route: string) {
  window.dispatchEvent(new CustomEvent('loafer-settings-route', {detail: route}));
}

interface OriginInfo {
  origin: string;
  usage: number;
  numCookies: number;
  hasPermissionSettings: boolean;
  isPartitioned: boolean;
}

interface SiteGroup {
  groupingKey: string;
  displayName: string;
  numCookies: number;
  origins: OriginInfo[];
}

// The sources a person can change: their own choices, and an automatic
// block they can lift. Policy, extensions and the rest show locked.
function editable(e: RawSiteException): boolean {
  return e.source === 'preference' || e.source === 'embargo' || e.source === 'default';
}

// What was typed, as a pattern for the site and its subdomains, as
// Privacy's kept-sites field makes it.
function sitePattern(typed: string): string {
  const text = typed.trim();
  if (!text) {
    return '';
  }
  if (/\s/.test(text)) {
    return '';  // URL() turns spaces into %20 and calls that a host
  }
  let host = text;
  try {
    host = new URL(text.includes('://') ? text : `http://${text}`).hostname;
  } catch {
    return '';
  }
  if (/^[\d.]+$/.test(host) || host.startsWith('[')) {
    return host;
  }
  // A host name: letters, digits, hyphens and dots (IDN already punycode),
  // with a dot in it, or localhost.
  if (!/^[a-z0-9.-]+$/i.test(host) || (!host.includes('.') && host !== 'localhost')) {
    return '';
  }
  return `[*.]${host.replace(/^www\./, '')}`;
}

export interface SiteSettingsGroup {
  page: HTMLElement;
  route: (sub: string) => void;
}

export function buildSiteSettings(): SiteSettingsGroup {
  const page = el('div');
  const indexView = el('div', 'view');
  const categoryView = el('div', 'view');
  categoryView.id = 'site-category-view';
  categoryView.hidden = true;
  const allView = el('div', 'view');
  allView.id = 'site-all-view';
  allView.hidden = true;
  const siteView = el('div', 'view');
  siteView.id = 'site-page-view';
  siteView.hidden = true;
  const extraView = el('div', 'view');
  extraView.id = 'site-extra-view';
  extraView.hidden = true;
  page.append(indexView, categoryView, allView, siteView, extraView);
  const views = [indexView, categoryView, allView, siteView, extraView];
  const showView = (v: HTMLElement) => {
    for (const x of views) {
      x.hidden = x !== v;
    }
    document.querySelector('.scroll')?.scrollTo(0, 0);
  };
  const backTo = (label: string, onClick: () => void, id = 'site-back') => {
    const b = el('button', 'back');
    b.id = id;
    b.append(icon('back'), document.createTextNode(label));
    b.addEventListener('click', onClick);
    return b;
  };

  let shown = '';  // the category shown, '' the index
  // The categories Chromium shows on this build (getCategoryList): the
  // feature-gated ones under More come and go between versions, and asking
  // for the default of one that isn't registered stops the browser.
  let visible: Set<string>|null = null;
  const available = (c: Category) => !c.more || !!visible?.has(c.type);
  const defaults = new Map<string, string>();

  // --- the index: every category, with its default ----------------------------
  const mainCard = card();
  mainCard.id = 'site-categories';
  const moreCard = card();
  moreCard.id = 'site-categories-more';
  const allRow = row({label: 'All sites', sub: 'Every site that stored something or has a setting, with what it uses.',
                      keywords: 'all sites storage data cookies usage site list',
                      onClick: () => openAll(), id: 'site-all'});
  const contentCard = card();
  contentCard.id = 'site-content';
  // Safety check's local parts (LOAF-290): what Loafer took back from
  // unused sites, first, while there is any.
  const revoked = revokedBlock(type => BY_TYPE.get(type)?.label || type, origin => {
    let o = origin;
    try {
      o = new URL(origin).origin;
    } catch {}
    openSite(o);
  });
  indexView.append(
      note('What sites may use, for every site. For the site you\'re on, use the controls beside the search bar.'),
      revoked, card(allRow), heading('Permissions'), mainCard, heading('More'), moreCard, heading('Content'), contentCard);
  let cookieMode = 1;  // blocked: ungoogled's default
  const {row: pdfRow, toggle: pdf} = toggleRow(
      {id: 'site-pdf', label: 'Download PDFs instead of opening them',
       sub: 'Off, they open in Loafer\'s own viewer.', keywords: 'pdf documents download open viewer'},
      on => setPref('plugins.always_open_pdf_externally', on));
  watchPref('plugins.always_open_pdf_externally', p => {
    pdf.set(Boolean(p.value));
    pdf.el.disabled = isLocked(p);
  });
  const zoomRow = row({label: 'Zoom per site', sub: 'The sites you zoomed in or out, kept for next time.',
                       keywords: 'zoom levels per site page size', onClick: () => openExtra('zoom'), id: 'site-zoom'});
  const handlersRow = row({label: 'Email and other links',
                           sub: 'Sites that open mailto: and other kinds of link for you.',
                           keywords: 'protocol handlers mailto links email default app',
                           onClick: () => openExtra('handlers'), id: 'site-handlers'});
  const defaultLabel = (c: Category) => {
    if (c.thirdParty) {
      return COOKIE_MODES[cookieMode] || '';
    }
    if (c.type === 'javascript-optimizer') {
      return '';
    }
    const v = defaults.get(c.type);
    return c.choices?.find(([value]) => value === v)?.[1] || '';
  };
  const drawIndex = () => {
    const rowFor = (c: Category) => {
      const r = row({label: c.label, sub: defaultLabel(c) || c.sub, keywords: `site settings permission ${c.sub}`,
                     onClick: () => openCategory(c.type), id: `site-cat-${c.type}`});
      r.classList.add('site-cat');
      r.dataset['type'] = c.type;
      return r;
    };
    mainCard.replaceChildren(...CATEGORIES.filter(c => !c.more && !c.content).map(rowFor));
    moreCard.replaceChildren(...CATEGORIES.filter(c => c.more && available(c)).map(rowFor));
    contentCard.replaceChildren(...CATEGORIES.filter(c => c.content).map(rowFor), zoomRow, handlersRow, pdfRow);
  };
  watchPref('profile.cookie_controls_mode', p => {
    cookieMode = Number(p.value);
    drawIndex();
  });
  const loadDefaults = async () => {
    if (!visible) {
      return;
    }
    await Promise.all(CATEGORIES.filter(c => c.choices && available(c)).map(async c => {
      const d = await sendWithPromise<{setting: string}>('getDefaultValueForContentType', c.type);
      defaults.set(c.type, d.setting);
    }));
    drawIndex();
  };

  // --- a category's page ---------------------------------------------------------
  let drawCategory: () => void = () => {};
  let drawChooser: () => void = () => {};
  const openCategory = (type: string) => {
    const c = BY_TYPE.get(type);
    if (!c || !visible || !available(c)) {
      return closeCategory();
    }
    shown = type;
    extraShown = '';
    history.replaceState(null, '', `#site-settings/${type}`);
    showView(categoryView);
    buildCategory(c);
  };
  const closeCategory = () => {
    shown = '';
    showView(indexView);
    history.replaceState(null, '', '#site-settings');
    loadDefaults();
  };

  const buildCategory = (c: Category) => {
    const parts: HTMLElement[] = [backTo('Site settings', closeCategory), heading(c.label), note(c.sub)];

    // The default.
    if (c.choices) {
      const choice = radios<string>(`site-default-${c.type}`, c.choices.map(([value, label]) => ({
        value, label,
        sub: value === 'block' ? 'For every site you haven\'t allowed below.' :
             value === 'ask' ? 'A site asks first; you choose there, and it\'s listed below.' :
             'For every site you haven\'t blocked below.',
      })), value => {
        send('setDefaultValueForContentType', [c.type, value]);
        defaults.set(c.type, value);
        // Chromium sends no change event for a default set from this page.
        sendWithPromise<{setting: string}>('getDefaultValueForContentType', c.type)
            .then(d => choice.set(d.setting));
      });
      const box = card(...choice.rows);
      box.id = 'site-default';
      parts.push(box);
      sendWithPromise<{setting: string, source?: string}>('getDefaultValueForContentType', c.type).then(d => {
        choice.set(d.setting);
        box.classList.toggle('locked', !!d.source && d.source !== 'preference' && d.source !== 'default');
      });
    }
    if (c.type === 'javascript-optimizer') {
      const choice = radios<number>('site-default-javascript-optimizer', [
        {value: 1, label: 'Allowed', sub: 'Sites run JavaScript at full speed.'},
        {value: 2, label: 'Off for sites you don\'t visit often',
         sub: 'Sites you rarely visit run it more safely, but slower.'},
        {value: 0, label: 'Off', sub: 'Every site runs it more safely, but slower, unless allowed below.'},
      ], v => setPref(JS_OPTIMIZER, v));
      const box = card(...choice.rows);
      box.id = 'site-default';
      parts.push(box);
      watchPref(JS_OPTIMIZER, p => {
        choice.set(Number(p.value));
        box.classList.toggle('locked', isLocked(p));
      });
    }
    if (c.thirdParty) {
      // The default is Privacy's (its three choices live there alone).
      const modeText = () => `${COOKIE_MODES[cookieMode] || ''}. Change it in Privacy.`;
      const mode = row({label: 'Every other site', sub: modeText(), id: 'site-tpc-mode',
                        keywords: 'third party cookies block allow privacy', onClick: () => goTo('privacy')});
      parts.push(card(mode));
      watchPref('profile.cookie_controls_mode', () => {
        mode.querySelector('.row-sub')!.textContent = modeText();
      });
    }
    if (c.promptPref) {
      const how = segmented<number>(`site-prompt-${c.type}`, [[0, 'Standard'], [1, 'Quieter']],
                                    v => setPref(c.promptPref!, v));
      const howRow = row({label: 'How sites ask', control: how.el, id: 'site-prompt-row',
                          sub: 'Quieter: a small icon in the search bar instead of a prompt over the page.'});
      howRow.classList.add('wide');
      parts.push(card(howRow));
      watchPref(c.promptPref, p => {
        how.set(Number(p.value) === 1 ? 1 : 0);
        howRow.hidden = defaults.get(c.type) === 'block';
      });
    }

    // The sites allowed and blocked.
    const allowed = card();
    allowed.id = 'site-allowed';
    const blocked = card();
    blocked.id = 'site-blocked';
    parts.push(heading('Allowed'), allowed, heading('Blocked'), blocked);

    if (!c.readOnly) {
      const input = el('input', 'site-input');
      input.id = 'site-add-input';
      input.placeholder = 'example.com';
      input.setAttribute('aria-label', `A site for ${c.label}`);
      const error = note('');
      error.id = 'site-add-error';
      error.hidden = true;
      const add = async (setting: string) => {
        const pattern = sitePattern(input.value);
        if (!pattern) {
          error.textContent = 'That isn\'t a site. Try example.com.';
          error.hidden = false;
          return;
        }
        const {isValid, reason} = await sendWithPromise<{isValid: boolean, reason: string}>(
            'isPatternValidForType', pattern, c.type);
        if (!isValid) {
          error.textContent = reason || 'That site can\'t be added here.';
          error.hidden = false;
          return;
        }
        if (c.thirdParty) {
          // Any site's cookies, embedded on this one: Chromium's own
          // third-party exception (add_site_dialog.ts).
          send('setCategoryPermissionForPattern', ['*', pattern, c.type, setting, false]);
        } else {
          send('setCategoryPermissionForPattern', [pattern, '', c.type, setting, false]);
        }
        input.value = '';
        error.hidden = true;
      };
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          add('allow');
        }
      });
      input.addEventListener('input', () => {
        error.hidden = true;
      });
      const bar = el('div', 'bar add-site');
      bar.append(input, button('Allow', () => add('allow'), 'site-add-allow'),
                 button('Block', () => add('block'), 'site-add-block'));
      parts.push(heading('Add a site'), bar, error);
    } else {
      parts.push(note('Sites are added here when you answer them. Change or remove one here.'));
    }

    categoryView.replaceChildren(...parts);

    const exceptionRow = (e: RawSiteException) => {
      const controls = el('div', 'controls');
      const flip = button(e.setting === 'allow' ? 'Block' : 'Allow',
                          () => send('setCategoryPermissionForPattern',
                                     [e.origin, e.embeddingOrigin, c.type, e.setting === 'allow' ? 'block' : 'allow', e.incognito]));
      flip.classList.add('site-flip');
      const remove = el('button', 'icon-btn site-remove');
      remove.setAttribute('aria-label', `Remove ${e.displayName || e.origin}`);
      remove.title = 'Remove';
      remove.append(icon('x'));
      remove.addEventListener('click', ev => {
        ev.stopPropagation();
        send('resetCategoryPermissionForPattern', [e.origin, e.embeddingOrigin, c.type, e.incognito]);
      });
      const locked = !editable(e);
      flip.disabled = remove.disabled = locked;
      controls.append(flip, remove);
      const sub = [!c.thirdParty && e.embeddingOrigin && e.embeddingOrigin !== e.origin && e.embeddingOrigin !== '*' ?
                       `Embedded on ${e.embeddingOrigin}` : '',
                   e.isEmbargoed ? 'Blocked automatically after being dismissed' : '',
                   locked ? (e.source === 'policy' ? 'Set by your administrator' :
                             e.source === 'extension' ? 'Set by an extension' : 'Set by Loafer') : '',
                   e.incognito ? 'Private windows' : ''].filter(Boolean).join(' · ');
      // "[*.]example.com" reads as the site, and its subdomains below it.
      const pattern = c.thirdParty ? e.embeddingOrigin : e.displayName || e.origin;
      const wide = pattern.startsWith('[*.]');
      const label = wide ? pattern.slice(4) : pattern;
      const r = row({label, sub: [wide ? 'And its subdomains' : '', sub].filter(Boolean).join(' · '), control: controls});
      r.classList.add('site-exception');
      r.dataset['origin'] = c.thirdParty ? e.embeddingOrigin : e.origin;
      r.dataset['setting'] = e.setting;
      return r;
    };
    // The devices given to sites (USB, serial, HID): one row a device and
    // site, taken back with its x.
    const devices = card();
    devices.id = 'site-devices';
    if (c.chooser) {
      categoryView.append(heading('Devices sites can use'), devices);
    }
    const drawDevices = async () => {
      const list = await sendWithPromise<ChooserException[]>('getChooserExceptionList', c.chooser);
      if (shown !== c.type) {
        return;
      }
      const rows = list.flatMap(d => d.sites.map(site => {
        const remove = el('button', 'icon-btn device-remove');
        remove.setAttribute('aria-label', `Take ${d.displayName} back from ${site.displayName || site.origin}`);
        remove.title = 'Remove';
        remove.append(icon('x'));
        remove.disabled = site.source !== 'preference';
        remove.addEventListener('click', () => send('resetChooserExceptionForSite', [c.chooser, site.origin, d.object]));
        const r = row({label: d.displayName, sub: site.displayName || site.origin, control: remove});
        r.classList.add('site-device');
        return r;
      }));
      devices.replaceChildren(...rows);
      if (!rows.length) {
        devices.append(note('None. A site gets a device when you pick it for the site.'));
      }
    };
    drawChooser = c.chooser ? drawDevices : () => {};
    drawChooser();

    drawCategory = async () => {
      const all = await sendWithPromise<RawSiteException[]>('getExceptionList', c.type);
      if (shown !== c.type) {
        return;
      }
      // Cookies: only the third-party ones; a site's own are Privacy's
      // kept sites.
      const list = c.type === 'cookies' ? all.filter(e => e.origin === '*') : all;
      const fill = (box: HTMLElement, setting: string, empty: string) => {
        const items = list.filter(e => e.setting === setting);
        box.replaceChildren(...items.map(exceptionRow));
        if (!items.length) {
          box.append(note(empty));
        }
      };
      fill(allowed, 'allow', 'None.');
      fill(blocked, 'block', 'None.');
    };
    drawCategory();
  };

  // --- all sites -------------------------------------------------------------------
  let groups: SiteGroup[] = [];
  let allFilter = '';
  const allList = card();
  allList.id = 'site-all-list';
  const allSearch = el('input', 'field');
  allSearch.id = 'site-all-search';
  allSearch.placeholder = 'Search sites';
  allSearch.setAttribute('aria-label', 'Search sites');
  allSearch.addEventListener('input', () => {
    allFilter = allSearch.value.trim().toLowerCase();
    drawAll();
  });
  allView.append(backTo('Site settings', () => closeAll(), 'site-all-back'), heading('All sites'),
                 allSearch, allList);
  const bytesText = new Map<number, string>();
  const bytes = async (n: number) => {
    if (!bytesText.has(n)) {
      bytesText.set(n, await sendWithPromise<string>('getFormattedBytes', n));
    }
    return bytesText.get(n)!;
  };
  const drawAll = async () => {
    const shownGroups = groups.filter(g => !allFilter || g.displayName.toLowerCase().includes(allFilter) ||
                                           g.origins.some(o => o.origin.toLowerCase().includes(allFilter)))
                              .sort((a, b) => a.displayName.localeCompare(b.displayName));
    const rows = await Promise.all(shownGroups.map(async g => {
      const usage = g.origins.reduce((t, o) => t + (o.usage || 0), 0);
      const cookies = g.numCookies || g.origins.reduce((t, o) => t + (o.numCookies || 0), 0);
      const sub = [usage ? await bytes(usage) : '', cookies ? `${cookies} cookie${cookies === 1 ? '' : 's'}` : '',
                   g.origins.length > 1 ? `${g.origins.length} addresses` : ''].filter(Boolean).join(' · ');
      const target = g.origins.find(o => !o.isPartitioned)?.origin || g.origins[0]?.origin || '';
      const r = row({label: g.displayName, sub, onClick: () => target && openSite(target)});
      r.classList.add('site-group');
      r.dataset['group'] = g.displayName;
      r.dataset['origin'] = target;
      return r;
    }));
    allList.replaceChildren(...rows);
    if (!rows.length) {
      allList.append(note(groups.length ? 'No site matches.' : 'No sites yet.'));
    }
  };
  const loadAll = async () => {
    groups = await sendWithPromise<SiteGroup[]>('getAllSites');
    drawAll();
  };
  // Usage and cookie counts come a little later than the list.
  addWebUiListener('onStorageListFetched', (list: SiteGroup[]) => {
    groups = list;
    if (!allView.hidden) {
      drawAll();
    }
  });
  const openAll = () => {
    shown = '';
    extraShown = '';
    history.replaceState(null, '', '#site-settings/all');
    showView(allView);
    loadAll();
  };
  const closeAll = () => {
    showView(indexView);
    history.replaceState(null, '', '#site-settings');
    loadDefaults();
  };

  // --- zoom per site, and the sites that open links ------------------------------------
  let extraShown = '';
  const openExtra = (which: string) => {
    shown = '';
    extraShown = which;
    history.replaceState(null, '', `#site-settings/${which}`);
    showView(extraView);
    const back = backTo('Site settings', () => closeExtra(), 'site-extra-back');
    if (which === 'zoom') {
      const list = card();
      list.id = 'site-zoom-list';
      extraView.replaceChildren(back, heading('Zoom per site'),
                                note('Zoom in or out on a site and it\'s kept for next time. Every other site uses the zoom in Look and feel.'),
                                list);
      send('fetchZoomLevels');
    } else {
      const {row: onRow, toggle: on} = toggleRow(
          {id: 'site-handlers-on', label: 'Sites can ask to open links',
           sub: 'A mail site, say, asking to open the mailto: links you click.',
           keywords: 'protocol handlers mailto links'},
          value => send('setHandlersEnabled', [value]));
      handlersToggle = on;
      const list = card();
      list.id = 'site-handlers-list';
      const ignored = card();
      ignored.id = 'site-handlers-ignored';
      extraView.replaceChildren(back, heading('Email and other links'), card(onRow), heading('Sites that open links'), list,
                                heading('Not allowed'), ignored);
      send('observeProtocolHandlers');
    }
  };
  const closeExtra = () => {
    extraShown = '';
    showView(indexView);
    history.replaceState(null, '', '#site-settings');
    loadDefaults();
  };
  const zoomRowFor = (z: ZoomLevel) => {
    const controls = el('div', 'controls');
    const remove = el('button', 'icon-btn zoom-remove');
    remove.setAttribute('aria-label', `Remove ${z.displayName}'s zoom`);
    remove.title = 'Remove';
    remove.append(icon('x'));
    remove.addEventListener('click', () => send('removeZoomLevel', [z.hostOrSpec]));
    controls.append(el('span', 'zoom-value', z.zoom), remove);
    const r = row({label: z.displayName, control: controls});
    r.classList.add('site-zoom-level');
    r.dataset['host'] = z.hostOrSpec;
    return r;
  };
  addWebUiListener('onZoomLevelsChanged', (levels: ZoomLevel[]) => {
    const list = extraView.querySelector<HTMLElement>('#site-zoom-list');
    if (!list || extraShown !== 'zoom') {
      return;
    }
    list.replaceChildren(...levels.map(zoomRowFor));
    if (!levels.length) {
      list.append(note('None. Zoom in on a page with Ctrl and + to keep it for that site.'));
    }
  });
  let handlersToggle: {set: (on: boolean) => void}|null = null;
  addWebUiListener('setHandlersEnabled', (enabled: boolean) => handlersToggle?.set(enabled));
  const handlerRow = (h: ProtocolHandler, name: string, isIgnored: boolean) => {
    const controls = el('div', 'controls');
    if (!isIgnored && !h.is_default) {
      const def = button('Use this one', () => send('setDefault', [h.protocol, h.spec]));
      def.classList.add('handler-default');
      controls.append(def);
    }
    const remove = el('button', 'icon-btn handler-remove');
    remove.setAttribute('aria-label', `Remove ${h.host}`);
    remove.title = 'Remove';
    remove.append(icon('x'));
    remove.addEventListener('click', () => send('removeHandler', [h.protocol, h.spec]));
    controls.append(remove);
    const sub = isIgnored ? `Asked to open ${name} links` :
        h.is_default ? `Opens ${name} links` : `Can open ${name} links`;
    const r = row({label: h.app_name || h.host, sub, control: controls});
    r.classList.add(isIgnored ? 'site-handler-ignored' : 'site-handler');
    r.dataset['protocol'] = h.protocol;
    r.dataset['spec'] = h.spec;
    r.dataset['default'] = String(!!h.is_default);
    return r;
  };
  addWebUiListener('setProtocolHandlers', (protocols: ProtocolHandlers[]) => {
    const list = extraView.querySelector<HTMLElement>('#site-handlers-list');
    if (!list || extraShown !== 'handlers') {
      return;
    }
    const rows = protocols.flatMap(p => p.handlers.map(h => handlerRow(h, p.protocol_display_name, false)));
    list.replaceChildren(...rows);
    if (!rows.length) {
      list.append(note('None yet.'));
    }
  });
  addWebUiListener('setIgnoredProtocolHandlers', (handlers: ProtocolHandler[]) => {
    const list = extraView.querySelector<HTMLElement>('#site-handlers-ignored');
    if (!list || extraShown !== 'handlers') {
      return;
    }
    list.replaceChildren(...handlers.map(h => handlerRow(h, h.protocol, true)));
    if (!handlers.length) {
      list.append(note('None.'));
    }
  });

  // --- a site's page ------------------------------------------------------------------
  let siteShown = '';
  const openSite = (origin: string) => {
    siteShown = origin;
    shown = '';
    extraShown = '';
    history.replaceState(null, '', `#site-settings/site/${encodeURIComponent(origin)}`);
    showView(siteView);
    // The site by its host, in the row's own case: as a heading the origin
    // read in capitals, "HTTP://127.0.0.1:9970/".
    let host = origin;
    try {
      const u = new URL(origin);
      host = u.protocol === 'https:' ? u.host : `${u.host} (${u.protocol.slice(0, -1)})`;
    } catch {}
    const usageLine = el('div', 'row-sub');
    usageLine.id = 'site-usage';
    const clear = button('Clear data', async () => {
      if (await confirmDialog({id: 'site-clear-dialog', title: `Clear ${host}'s data?`,
                               body: 'Its cookies and everything it stored are deleted: you\'re logged out of it. Its permissions stay.',
                               confirm: 'Clear'})) {
        send('clearUnpartitionedUsage', [origin]);
        setTimeout(() => send('fetchUsageTotal', [origin]), 400);
      }
    }, 'site-clear');
    const usageRow = row({label: host, control: clear, id: 'site-usage-row'});
    usageRow.querySelector('.row-text')!.appendChild(usageLine);
    const permissions = card();
    permissions.id = 'site-permissions';
    const reset = button('Reset permissions', async () => {
      if (await confirmDialog({id: 'site-reset-dialog', title: `Reset ${host}'s permissions?`,
                               body: 'Every permission goes back to the default for all sites.', confirm: 'Reset'})) {
        send('setOriginPermissions', [origin, null, 'default']);
        setTimeout(drawPermissions, 300);
      }
    }, 'site-reset');
    siteView.replaceChildren(backTo('All sites', () => openAll(), 'site-page-back'), heading('Data stored'),
                             card(usageRow), heading('Permissions'), permissions, card(row({label: 'Reset every permission', control: reset})));
    usageLine.textContent = 'Counting…';
    send('fetchUsageTotal', [origin]);

    const drawPermissions = async () => {
      // Only types Loafer knows, and Chromium shows for this site.
      const offered = (await sendWithPromise<string[]>('getCategoryList', origin))
                          .filter(t => BY_TYPE.has(t) && BY_TYPE.get(t)!.choices)
                          .sort((a, b) => BY_TYPE.get(a)!.label.localeCompare(BY_TYPE.get(b)!.label));
      const list = await sendWithPromise<RawSiteException[]>('getOriginPermissions', origin, offered);
      if (siteShown !== origin) {
        return;
      }
      permissions.replaceChildren(...offered.map(type => {
        const c = BY_TYPE.get(type)!;
        const e = list.find(x => x.type === type);
        const pick = el('select', 'select');
        pick.id = `site-perm-${type}`;
        pick.setAttribute('aria-label', c.label);
        const defLabel = c.choices!.find(([v]) => v === defaults.get(type))?.[1];
        const options: Array<[string, string]> = [['default', defLabel ? `Default (${defLabel.toLowerCase()})` : 'Default'],
                                                  ['allow', 'Allow'], ['block', 'Block']];
        for (const [v, label] of options) {
          const o = el('option', '', label);
          o.value = v;
          pick.append(o);
        }
        pick.value = !e || e.source === 'default' ? 'default' : e.setting;
        pick.disabled = !!e && !editable(e);
        pick.addEventListener('change', () => send('setOriginPermissions', [origin, type, pick.value]));
        const r = row({label: c.label, control: pick, sub: e && !editable(e) ?
                           (e.source === 'policy' ? 'Set by your administrator' : 'Set by an extension') : ''});
        r.classList.add('site-perm');
        r.dataset['type'] = type;
        return r;
      }));
    };
    drawPermissions();
  };
  addWebUiListener('usage-total-changed', (origin: string, usage: string, cookies: string) => {
    const line = siteView.querySelector<HTMLElement>('#site-usage');
    if (line && origin === siteShown) {
      line.textContent = [usage, cookies].filter(Boolean).join(' · ') || 'Nothing stored.';
    }
  });

  // Changes from elsewhere -- the site-controls panel, a site's prompt.
  addWebUiListener('contentSettingSitePermissionChanged', (type: string) => {
    if (type === shown) {
      drawCategory();
    }
  });
  addWebUiListener('contentSettingCategoryChanged', (type: string) => {
    if (type === shown) {
      drawCategory();
    }
    if (!shown) {
      loadDefaults();
    }
  });

  addWebUiListener('contentSettingChooserPermissionChanged', () => {
    if (shown && BY_TYPE.get(shown)?.chooser) {
      drawChooser();
    }
  });

  // A route that came before the list: followed once it's in.
  let pending = '';
  const ready = sendWithPromise<string[]>('getCategoryList', 'https://example.com').then(list => {
    visible = new Set(list);
    drawIndex();
    loadDefaults();
    if (pending) {
      openCategory(pending);
      pending = '';
    }
  });
  drawIndex();
  void ready;

  return {
    page,
    route: (sub: string) => {
      // The ⋯ menu's note (LOAF-290): the index, at what was taken back.
      if (sub === 'revoked') {
        if (shown || indexView.hidden) {
          extraShown = '';
          closeCategory();
        }
        requestAnimationFrame(() => revoked.scrollIntoView({block: 'start'}));
        return;
      }
      if (sub === 'all') {
        openAll();
        return;
      }
      if (sub === 'zoom' || sub === 'handlers') {
        openExtra(sub);
        return;
      }
      if (sub.startsWith('site/')) {
        openSite(decodeURIComponent(sub.slice(5)));
        return;
      }
      if (sub && BY_TYPE.has(sub)) {
        if (visible) {
          openCategory(sub);
        } else {
          pending = sub;
        }
      } else if (shown || indexView.hidden) {
        extraShown = '';
        closeCategory();
      }
    },
  };
}
