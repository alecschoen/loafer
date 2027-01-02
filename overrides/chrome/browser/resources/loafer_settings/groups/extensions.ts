// Extensions (LOAF-193): Loafer's own Extensions page, in the Settings
// window, in place of chrome://extensions for everything that leads there --
// the menu's Extensions, the site-controls panel's Manage, an extension's
// Manage extension, which opens it on that extension. Through the APIs
// Chromium's page uses: developerPrivate and management. chrome://extensions
// stays, by its address.
import {callbackRouter, handler} from '../browser_proxy.js';
import {addWebUiListener, sendWithPromise} from '../chromium_handlers.js';
import {button, card, el, heading, icon, note, radios, row, toggle, toggleRow} from '../rows.js';
import type {Toggle} from '../rows.js';

type Info = chrome.developerPrivate.ExtensionInfo;
const dp = chrome.developerPrivate;

// What the page lists: extensions and apps, not themes or shared modules.
function listed(e: Info): boolean {
  return (e.type as string) !== 'THEME' && (e.type as string) !== 'SHARED_MODULE';
}

function enabled(e: Info): boolean {
  return (e.state as string) === 'ENABLED';
}

function img(e: Info): HTMLElement {
  const i = el('img', 'ext-icon');
  i.src = e.iconUrl;
  i.alt = '';
  return i;
}

function errorCount(e: Info): number {
  return (e.runtimeErrors || []).length + (e.manifestErrors || []).length;
}

// What the store says is wrong with one of its own (LOAF-675). Only malware
// is switched off for it.
type Mark = 'malware'|'policy'|'unwanted';

// The last web store check, as the Privacy group says it (LOAF-91), and where
// the extensions are from (LoaferWebstoreHandler::BuildState()).
interface WebstoreState {
  mode: number;  // 0 off, 1 automatic, 2 on request
  lastCheck: number;
  checking: boolean;
  updatable: number;
  cameFromStoreCount: number;
  elsewhere: string[];  // ids: updated by their own sites, over https
  marks: Record<string, Mark>;
}

const MARK_TEXT: Record<Mark, string> = {
  malware: 'Switched off: the Chrome Web Store says this is malware.',
  policy: 'No longer in the Chrome Web Store: it broke the store\'s rules',
  unwanted: 'Flagged by the Chrome Web Store: it may do things you don\'t want',
};

// |e| says a warning: the triangle, then |text|, in the warning's colour.
function warn(e: HTMLElement, text: string) {
  e.classList.add('warn-line');
  e.replaceChildren(icon('warning'), text);
}

export interface ExtensionsGroup {
  page: HTMLElement;
  route: (sub: string) => void;
}

export function buildExtensions(): ExtensionsGroup {
  const page = el('div');
  const listView = el('div', 'view');
  const detailView = el('div', 'view');
  detailView.hidden = true;
  // Which extensions may run on which sites (LOAF-94), grouped by site.
  const sitesView = el('div', 'view');
  sitesView.hidden = true;
  sitesView.id = 'ext-sites-view';
  page.append(listView, detailView, sitesView);

  let extensions: Info[] = [];
  let shown = '';  // the extension whose details show, '' the list
  let store: WebstoreState = {mode: 0, lastCheck: 0, checking: false, updatable: 0,
                              cameFromStoreCount: 0, elsewhere: [], marks: {}};
  const malware = (e: Info) => store.marks[e.id] === 'malware';

  // --- developer mode ---------------------------------------------------------
  const {row: devRow, toggle: devToggle} = toggleRow(
      {id: 'ext-dev-mode', label: 'Developer mode', keywords: 'developer unpacked load pack',
       sub: 'Load an extension from a folder, pack one, and see what goes wrong in yours.'},
      on => dp.updateProfileConfiguration({inDeveloperMode: on}));
  const loadButton = button('Load unpacked', () => {
    dp.loadUnpacked({failQuietly: true, populateError: true}).catch(() => {});
  }, 'ext-load-unpacked');
  const packButton = button('Pack extension', () => packExtension(), 'ext-pack');
  const updateButton = button('Update', () => {
    updateButton.disabled = true;
    dp.autoUpdate().finally(() => updateButton.disabled = false);
  }, 'ext-update');
  const devTools = el('div', 'controls');
  devTools.append(loadButton, packButton, updateButton);
  const devToolsRow = row({label: 'For developers', keywords: 'load unpacked pack update developer',
                           control: devTools, id: 'ext-dev-tools'});
  devToolsRow.classList.add('wide');

  // --- updates from the Chrome Web Store (LOAF-91) ---------------------------
  const storeSub = el('div', 'row-sub');
  storeSub.id = 'ext-store-state';
  const storeCheck = button('Check for updates', async () => {
    storeCheck.disabled = true;
    storeCheck.textContent = 'Checking…';
    await sendWithPromise('checkLoaferExtensionUpdates');
    drawStore(await sendWithPromise<WebstoreState>('getLoaferWebstoreState'));
  }, 'ext-store-check');
  const storeRow = row({label: 'Updates from the Chrome Web Store', control: storeCheck,
                        keywords: 'web store updates check google', id: 'ext-store'});
  storeRow.querySelector('.row-text')!.appendChild(storeSub);
  const storeStale = el('div', 'warn-row');
  storeStale.id = 'ext-store-stale';
  const drawStore = (s: WebstoreState) => {
    // What the extensions' own rows say of it (LOAF-675).
    const inRows = (x: WebstoreState) => JSON.stringify([x.mode === 0, x.elsewhere, x.marks]);
    const changed = inRows(s) !== inRows(store);
    store = s;
    if (changed) {
      refresh();
    }
    const days = Math.floor((Date.now() - s.lastCheck) / (24 * 60 * 60 * 1000));
    const when = !s.lastCheck ? 'not checked yet' : days <= 0 ? 'last checked today' :
        days === 1 ? 'last checked yesterday' : `last checked ${days} days ago`;
    storeSub.textContent = s.mode === 0 ? 'Off: Loafer doesn\'t contact Google for extensions. Change it in Privacy.' :
        s.mode === 1 ? `Automatic, ${when}` : `When you ask, ${when}`;
    storeCheck.hidden = s.mode !== 2;
    storeCheck.disabled = s.checking;
    storeCheck.textContent = s.checking ? 'Checking…' : 'Check for updates';
    let warning = '';
    if (s.mode === 2 && s.updatable > 0 && !s.lastCheck) {
      warning = 'Your extensions haven\'t been checked for updates yet. Outdated extensions can be a security risk.';
    } else if (s.mode === 2 && s.updatable > 0 && days >= 30) {
      warning = `Your extensions haven't been checked for updates in ${days} days. Outdated extensions can be a security risk.`;
    } else if (s.mode === 0 && s.cameFromStoreCount === 1) {
      warning = '1 extension came from the Chrome Web Store. While the store is off it gets no updates, and Loafer can\'t tell you if it turns out to be malware.';
    } else if (s.mode === 0 && s.cameFromStoreCount > 1) {
      warning = `${s.cameFromStoreCount} extensions came from the Chrome Web Store. While it's off they get no updates, and Loafer can't tell you if one turns out to be malware.`;
    }
    storeStale.textContent = warning;
    storeStale.hidden = !warning;
  };
  addWebUiListener('loafer-webstore-changed', (s: WebstoreState) => drawStore(s));

  // --- the list -------------------------------------------------------------
  const list = card();
  list.id = 'ext-list';
  const empty = note('No extensions yet. With the Chrome Web Store on (in Privacy), Add to Chrome on its pages installs them here.');
  empty.id = 'ext-empty';
  const dropNote = note('Drop a .crx file or an extension\'s folder on this page to install it.');
  const sitesRow = row({label: 'Sites', keywords: 'site access hosts where run allowed',
                        sub: 'Which extensions may run on which sites.',
                        onClick: () => openSites(), id: 'ext-sites-open'});
  // From an import (LOAF-157): the other device's Web Store extensions not
  // installed here, each to install from its store page, or dismiss.
  const pendingWrap = el('div');
  pendingWrap.id = 'ext-pending';
  pendingWrap.hidden = true;
  const loadPending = async () => {
    const {extensions: pending} = await handler.getPendingExtensions();
    pendingWrap.hidden = pending.length === 0;
    const rowsOf = pending.map(p => {
      const dismiss = el('button', 'icon-btn');
      dismiss.title = 'Not on this device';
      dismiss.setAttribute('aria-label', `Dismiss ${p.name}`);
      dismiss.append(icon('x'));
      dismiss.addEventListener('click', () => handler.dismissPendingExtension(p.id));
      const controls = el('div', 'controls');
      controls.append(button('Install', () => handler.installPendingExtension(p.id)), dismiss);
      const r = row({label: p.name, sub: 'Opens its Chrome Web Store page.', control: controls});
      r.classList.add('pending-row');
      r.dataset['id'] = p.id;
      return r;
    });
    pendingWrap.replaceChildren(
        heading('From your other device'), card(...rowsOf),
        note('Installing needs the Chrome Web Store: Updates from the Chrome Web Store, above, not off.'));
  };
  callbackRouter.onPendingExtensionsChanged.addListener(() => loadPending());
  loadPending();

  listView.append(card(devRow, devToolsRow), card(storeRow), storeStale, card(sitesRow),
                  pendingWrap, heading('Installed'), list, empty, dropNote);

  // One row per extension, kept: its listeners read |extensions| by id.
  const rows = new Map<string, {row: HTMLElement, toggle: Toggle}>();
  const drawList = () => {
    const items = extensions.filter(listed).sort((a, b) => a.name.localeCompare(b.name));
    for (const [id, r] of rows) {
      if (!items.some(e => e.id === id)) {
        r.row.remove();
        rows.delete(id);
      }
    }
    for (const e of items) {
      let r = rows.get(e.id);
      if (!r) {
        const t = toggle(`ext-toggle-${e.id}`, on => chrome.management.setEnabled(e.id, on));
        const controls = el('div', 'controls');
        controls.append(t.el, icon('chevron'));
        const rr = row({label: e.name, sub: '', control: controls, id: `ext-${e.id}`});
        rr.classList.add('clickable');
        rr.prepend(img(e));
        rr.addEventListener('click', () => openDetails(e.id));
        r = {row: rr, toggle: t};
        rows.set(e.id, r);
      }
      r.row.querySelector('.row-label')!.textContent = e.name;
      const sub = r.row.querySelector<HTMLElement>('.row-sub') ||
          r.row.querySelector('.row-text')!.appendChild(el('div', 'row-sub'));
      const errors = errorCount(e);
      const mark = store.marks[e.id];
      if (malware(e)) {
        warn(sub, MARK_TEXT.malware);
      } else {
        sub.classList.remove('warn-line');
        sub.textContent = [e.version, mark ? MARK_TEXT[mark] : e.description,
                           errors ? `${errors} error${errors === 1 ? '' : 's'}` : '',
                           store.mode === 0 && store.elsewhere.includes(e.id) ? 'Updates from its own site' : '']
                              .filter(Boolean).join(' · ');
      }
      r.row.querySelector<HTMLImageElement>('.ext-icon')!.src = e.iconUrl;
      r.toggle.set(enabled(e) && !malware(e));
      r.toggle.el.disabled = !e.userMayModify || malware(e);
      r.row.dataset['search'] = `${e.name} ${e.description} extension add-on`.toLowerCase();
      list.appendChild(r.row);  // in order
    }
    list.hidden = items.length === 0;
    empty.hidden = items.length > 0;
  };

  // --- one extension's details ------------------------------------------------
  // --- sites (LOAF-94) ---------------------------------------------------------
  // Every site an extension has been given -- chosen here, or "Always on this
  // site" in a page's site controls -- with the extensions on it; then the
  // ones that run everywhere, and the ones that ask on each site.
  let sitesOpen = false;
  let sitesFilter = '';
  // "Never on this site" (LOAF-94): extension id -> origins, from the browser.
  let neverSites: {[id: string]: string[]} = {};
  const loadNever = async () => {
    neverSites = (await handler.getExtensionNeverSites()).sites;
    drawSites();
    // Only once the extension is listed: drawn before, the details give up
    // and clear the route -- a Settings window opened on an extension's page
    // came up on the list instead.
    if (shown && extensions.some(x => x.id === shown)) {
      drawDetails();
    }
  };
  callbackRouter.onExtensionNeverSitesChanged.addListener(() => loadNever());
  const undoButton = (id: string, origin: string, name: string) => {
    const b = button('Undo', () => handler.setExtensionNeverSite(id, origin, false));
    b.title = `Let ${name} ask on ${pretty(origin)} again`;
    b.classList.add('never-undo');
    return b;
  };
  const pretty = (host: string) => host.replace(/^[a-z*]+:\/\//, '').replace(/\/\*$/, '');
  const openSites = () => {
    sitesOpen = true;
    shown = '';
    history.replaceState(null, '', '#extensions/sites');
    drawSites();
    listView.hidden = true;
    detailView.hidden = true;
  };
  const closeSites = () => {
    sitesOpen = false;
    sitesView.hidden = true;
    history.replaceState(null, '', '#extensions');
    listView.hidden = false;
  };
  const extRow = (e: Info, control?: HTMLElement) => {
    const r = row({label: e.name, control, onClick: () => { sitesOpen = false; sitesView.hidden = true; openDetails(e.id); },
                   id: ''});
    r.classList.add('site-ext');
    r.dataset['id'] = e.id;
    r.prepend(img(e));
    return r;
  };
  const search = el('input', 'field');
  search.id = 'ext-sites-search';
  search.placeholder = 'Search sites and extensions';
  search.addEventListener('input', () => {
    sitesFilter = search.value.trim().toLowerCase();
    drawSites();
  });
  const sitesBody = el('div');
  const drawSites = () => {
    if (!sitesOpen) {
      return;
    }
    sitesView.hidden = false;
    if (!sitesView.contains(search)) {
      const back = el('button', 'back');
      back.id = 'ext-sites-back';
      back.append(icon('back'), document.createTextNode('All extensions'));
      back.addEventListener('click', closeSites);
      sitesView.append(back, heading('Sites'),
                       note('Where your extensions may run. Allow one on a site from that site\'s controls, beside the search bar.'),
                       search, sitesBody);
    }
    const items = extensions.filter(listed).sort((a, b) => a.name.localeCompare(b.name));
    const bySite = new Map<string, Info[]>();
    const everywhere: Info[] = [];
    const asking: Info[] = [];
    for (const e of items) {
      const hosts = e.permissions.runtimeHostPermissions;
      if (!hosts) {
        continue;
      }
      const access = hosts.hostAccess as string;
      if (access === 'ON_ALL_SITES') {
        everywhere.push(e);
        continue;
      }
      const granted = hosts.hosts.filter(h => h.granted);
      if (access === 'ON_CLICK' && !granted.length) {
        asking.push(e);
      }
      for (const h of granted) {
        bySite.set(h.host, [...(bySite.get(h.host) || []), e]);
      }
    }
    const f = sitesFilter;
    const matches = (host: string, e: Info) => !f || pretty(host).toLowerCase().includes(f) || e.name.toLowerCase().includes(f);
    const parts: HTMLElement[] = [];
    for (const host of [...bySite.keys()].sort((a, b) => pretty(a).localeCompare(pretty(b)))) {
      const exts = bySite.get(host)!.filter(e => matches(host, e));
      if (!exts.length) {
        continue;
      }
      const c = card(...exts.map(e => {
        const remove = el('button', 'icon-btn');
        remove.title = `Remove ${pretty(host)} from ${e.name}`;
        remove.appendChild(icon('x'));
        remove.addEventListener('click', ev => {
          ev.stopPropagation();
          dp.removeHostPermission(e.id, host);
        });
        return extRow(e, remove);
      }));
      c.classList.add('site-card');
      c.dataset['site'] = pretty(host);
      parts.push(heading(pretty(host)), c);
    }
    const all = everywhere.filter(e => matches('', e));
    if (all.length) {
      const c = card(...all.map(e => extRow(e)));
      c.id = 'ext-sites-everywhere';
      parts.push(heading('On every site'), c);
    }
    // Told "Never on this site": it doesn't ask there, and stays held back.
    const never = items.flatMap(e => (neverSites[e.id] || []).map(origin => ({e, origin})))
                      .filter(x => matches(x.origin, x.e))
                      .sort((a, b) => pretty(a.origin).localeCompare(pretty(b.origin)));
    if (never.length) {
      const c = card(...never.map(({e, origin}) => {
        const r = extRow(e, undoButton(e.id, origin, e.name));
        r.classList.add('never-row');
        r.dataset['site'] = pretty(origin);
        const sub = el('div', 'row-sub', `Never on ${pretty(origin)}`);
        r.querySelector('.row-text')?.appendChild(sub);
        return r;
      }));
      c.id = 'ext-sites-never';
      parts.push(heading('Never on this site'), c);
    }
    const ask = asking.filter(e => matches('', e));
    if (ask.length) {
      const c = card(...ask.map(e => extRow(e)));
      c.id = 'ext-sites-asking';
      parts.push(heading('Asks on each site'), c);
    }
    if (!parts.length) {
      const n = note(f ? 'Nothing matches.' : 'No extension has been given a site yet.');
      n.id = 'ext-sites-none';
      parts.push(n);
    }
    sitesBody.replaceChildren(...parts);
  };

  const openDetails = (id: string) => {
    shown = id;
    history.replaceState(null, '', `#extensions/${id}`);
    drawDetails();
  };
  const closeDetails = () => {
    shown = '';
    history.replaceState(null, '', '#extensions');
    drawDetails();
  };

  const drawDetails = () => {
    const e = extensions.find(x => x.id === shown);
    listView.hidden = !!e;
    detailView.hidden = !e;
    if (!e) {
      shown = '';
      return;
    }
    const back = el('button', 'back');
    back.id = 'ext-back';
    back.append(icon('back'), document.createTextNode('All extensions'));
    back.addEventListener('click', closeDetails);

    const top = row({label: e.name, sub: `Version ${e.version}`,
                     control: toggle(`ext-detail-toggle`, on => chrome.management.setEnabled(e.id, on)).el,
                     id: 'ext-detail-head'});
    top.prepend(img(e));
    const detailToggle = top.querySelector<HTMLButtonElement>('.toggle')!;
    detailToggle.classList.toggle('on', enabled(e) && !malware(e));
    detailToggle.disabled = !e.userMayModify || malware(e);

    const removable = e.userMayModify && !e.mustRemainInstalled;
    const removeButton = (id: string) => button('Remove', () => {
      chrome.management.uninstall(e.id, {showConfirmDialog: true}).catch(() => {});
    }, id);

    const parts: HTMLElement[] = [back, card(top)];
    if (malware(e)) {
      const why = row({label: 'The Chrome Web Store says this is malware',
                       sub: 'Loafer switched it off. It can\'t be switched on unless the store takes that back.',
                       control: removable ? removeButton('ext-malware-remove') : undefined,
                       id: 'ext-malware'});
      const label = why.querySelector<HTMLElement>('.row-label')!;
      warn(label, label.textContent);
      parts.push(card(why));
    }
    if (e.description) {
      parts.push(note(e.description));
    }

    // Where it may run, and on the search bar.
    const access: HTMLElement[] = [];
    access.push(toggleRow({id: 'ext-pin', label: 'Pin to the search bar', keywords: 'pin toolbar search bar',
                           sub: 'Its button next to the address, in the sidebar.'},
                          on => dp.updateExtensionConfiguration({extensionId: e.id, pinnedToToolbar: on})).row);
    access.push(toggleRow({id: 'ext-incognito', label: 'Allow in private windows', keywords: 'incognito private',
                           sub: 'Loafer can\'t stop it from recording what you do in them.'},
                          on => dp.updateExtensionConfiguration({extensionId: e.id, incognitoAccess: on})).row);
    if (e.fileAccess.isEnabled) {
      access.push(toggleRow({id: 'ext-files', label: 'Allow access to file URLs', keywords: 'file local',
                             sub: 'Pages opened from your computer.'},
                            on => dp.updateExtensionConfiguration({extensionId: e.id, fileAccess: on})).row);
    }
    const accessCard = card(...access);
    parts.push(heading('Where it runs'), accessCard);
    const set = (id: string, on: boolean) => accessCard.querySelector(`#${id}`)?.classList.toggle('on', on);
    set('ext-pin', !!e.pinnedToToolbar);
    set('ext-incognito', e.incognitoAccess.isActive);
    set('ext-files', e.fileAccess.isActive);
    accessCard.querySelector<HTMLElement>('#ext-incognito-row')!.hidden = !e.incognitoAccess.isEnabled;

    const hosts = e.permissions.runtimeHostPermissions;
    if (hosts) {
      const siteAccess = radios<string>('ext-sites', [
        {value: 'ON_CLICK', label: 'When you click it', sub: 'It asks each time, on the site you are on.'},
        {value: 'ON_SPECIFIC_SITES', label: 'On sites you choose', sub: 'Only the sites listed below.'},
        {value: 'ON_ALL_SITES', label: 'On every site', sub: 'It can read and change every page you open.'},
      ], access => dp.updateExtensionConfiguration({
        extensionId: e.id, hostAccess: access as chrome.developerPrivate.HostAccess}));
      siteAccess.set((hosts.hostAccess as string));
      const siteRows = hosts.hosts.filter(h => h.granted).map(h => {
        const remove = el('button', 'icon-btn');
        remove.title = 'Remove';
        remove.appendChild(icon('x'));
        remove.addEventListener('click', ev => {
          ev.stopPropagation();
          dp.removeHostPermission(e.id, h.host);
        });
        return row({label: h.host, control: remove, id: ''});
      });
      const add = el('input', 'field');
      add.id = 'ext-site-add';
      add.placeholder = 'https://example.com/*';
      add.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && add.value.trim()) {
          dp.addHostPermission(e.id, add.value.trim()).catch(() => {});
          add.value = '';
        }
      });
      const addRow = row({label: 'Add a site', control: add, id: 'ext-site-add-row'});
      addRow.hidden = (hosts.hostAccess as string) !== 'ON_SPECIFIC_SITES';
      parts.push(heading('Site access'), card(...siteAccess.rows, ...siteRows, addRow));
      // The sites it was told Never on (LOAF-94), each with Undo.
      const never = neverSites[e.id] || [];
      if (never.length) {
        const c = card(...never.map(origin => {
          const r = row({label: pretty(origin), control: undoButton(e.id, origin, e.name), id: ''});
          r.classList.add('never-row');
          return r;
        }));
        c.id = 'ext-never-sites';
        parts.push(heading('Never asks on'), c);
      }
    }

    // What it may do.
    const perms = e.permissions.simplePermissions;
    if (perms.length) {
      parts.push(heading('It can'), card(...perms.map(p => row({label: p.message,
                                                                 sub: p.submessages.join(' · ')}))));
    }

    // Its keyboard shortcuts.
    if (e.commands.length) {
      parts.push(heading('Keyboard shortcuts'), card(...e.commands.map(c => commandRow(e, c))));
    }

    // Errors, in developer mode.
    const errors = [...(e.manifestErrors || []).map(x => x.message),
                    ...(e.runtimeErrors || []).map(x => x.message)];
    if (errors.length) {
      const clear = button('Clear', () => dp.deleteExtensionErrors({extensionId: e.id}), 'ext-errors-clear');
      parts.push(heading('Errors'),
                 card(...errors.map(m => row({label: m})), row({label: '', control: clear})));
    }

    const more: HTMLElement[] = [];
    if (e.optionsPage) {
      more.push(row({label: 'Extension options', keywords: 'options preferences',
                     onClick: () => {
                       // Embedded (LOAF-203): here; otherwise a tab in the main window.
                       if (e.optionsPage && !e.optionsPage.openInTab) {
                         openOptions(e);
                       } else {
                         handler.openExtensionOptions(e.id);
                       }
                     }, id: 'ext-options'}));
    }
    more.push(row({label: 'Source', sub: e.locationText || ((e.location as string) === 'FROM_STORE' ? 'Chrome Web Store' :
                                                               (e.location as string) === 'UNPACKED' ? `Unpacked: ${e.prettifiedPath || e.path || ''}` :
                                                               'Installed from elsewhere'),
                   control: el('span', 'value', e.id), id: 'ext-source'}));
    if (removable) {
      more.push(row({label: 'Remove extension', keywords: 'uninstall delete remove',
                     control: removeButton('ext-remove'),
                     id: 'ext-remove-row'}));
    }
    parts.push(card(...more));
    detailView.replaceChildren(...parts);
  };

  // A command's keys, recorded as the Shortcuts group records Loafer's:
  // click, press; Backspace removes, Escape cancels.
  const commandRow = (e: Info, c: chrome.developerPrivate.Command): HTMLElement => {
    const chord = el('button', 'chord', c.keybinding || 'Not set');
    chord.classList.toggle('disabled', !c.keybinding);
    let recording = false;
    chord.addEventListener('click', ev => {
      ev.stopPropagation();
      recording = true;
      chord.textContent = 'Press keys…';
      chord.classList.add('recording');
      dp.setShortcutHandlingSuspended(true);
    });
    const stop = () => {
      recording = false;
      chord.classList.remove('recording');
      chord.textContent = c.keybinding || 'Not set';
      dp.setShortcutHandlingSuspended(false);
    };
    chord.addEventListener('blur', () => recording && stop());
    chord.addEventListener('keydown', ev => {
      if (!recording) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        stop();
        return;
      }
      if (ev.key === 'Backspace' || ev.key === 'Delete') {
        dp.updateExtensionCommand({extensionId: e.id, commandName: c.name, keybinding: ''});
        stop();
        return;
      }
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key) || !(ev.ctrlKey || ev.altKey)) {
        return;  // an extension's shortcut needs Ctrl or Alt
      }
      const key = /^[a-z0-9]$/i.test(ev.key) ? ev.key.toUpperCase() :
          /^F\d{1,2}$/.test(ev.key) ? ev.key : ev.key === ',' ? 'Comma' : ev.key === '.' ? 'Period' : '';
      if (!key) {
        return;
      }
      const keys = [ev.ctrlKey ? 'Ctrl' : '', ev.altKey ? 'Alt' : '', ev.shiftKey ? 'Shift' : '', key]
                       .filter(Boolean).join('+');
      dp.updateExtensionCommand({extensionId: e.id, commandName: c.name, keybinding: keys});
      c.keybinding = keys;
      stop();
    });
    return row({label: c.description || c.name, control: chord, keywords: 'keyboard shortcut command'});
  };

  // Pack: a folder, then its key if there is one; Chromium writes the .crx
  // beside it.
  const packExtension = async () => {
    const folder = await dp.choosePath(dp.SelectType.FOLDER, dp.FileType.LOAD).catch(() => '');
    if (!folder) {
      return;
    }
    const r = await dp.packDirectory(folder, '', 0);
    alertNote(r.message);
  };
  const alertNote = (text: string) => {
    const n = note(text);
    n.classList.add('flash');
    listView.prepend(n);
    setTimeout(() => n.remove(), 8000);
  };

  // --- embedded options (LOAF-203) -------------------------------------------
  // An extension whose options don't open in a tab shows them here, over its
  // details: the <extensionoptions> view chrome://extensions uses, sized to
  // the page it holds, in the window's colours.
  interface ExtensionOptionsElement extends HTMLElement {
    extension: string;
    onclose: (() => void)|null;
    onpreferredsizechanged: ((size: {width: number, height: number}) => void)|null;
  }
  const OPTIONS_MIN_WIDTH = 400;
  const OPTIONS_MAX_HEIGHT = 640;
  const optionsLayer = el('div', 'options-layer');
  optionsLayer.id = 'ext-options-dialog';
  optionsLayer.hidden = true;
  const optionsBox = el('div', 'options-box');
  optionsBox.setAttribute('role', 'dialog');
  optionsBox.setAttribute('aria-modal', 'true');
  optionsBox.tabIndex = -1;
  const optionsHead = el('div', 'options-head');
  const optionsBody = el('div', 'options-body');
  optionsBox.append(optionsHead, optionsBody);
  optionsLayer.append(optionsBox);
  document.body.append(optionsLayer);
  let optionsFor = '';  // the extension whose options show, '' none
  let optionsView: ExtensionOptionsElement|null = null;
  let optionsShowTimer = 0;

  const closeOptions = () => {
    if (!optionsFor) {
      return;
    }
    const id = optionsFor;
    optionsFor = '';
    clearTimeout(optionsShowTimer);
    optionsView?.remove();  // takes the options page down with it
    optionsView = null;
    optionsLayer.hidden = true;
    optionsBox.classList.remove('sized');
    if (location.hash === `#extensions/${id}/options`) {
      history.replaceState(null, '', shown ? `#extensions/${shown}` : '#extensions');
    }
  };
  const openOptions = (e: Info) => {
    closeOptions();
    optionsFor = e.id;
    const name = el('span', 'options-name', e.name);
    const close = el('button', 'icon-btn');
    close.id = 'ext-options-close';
    close.title = 'Close';
    close.setAttribute('aria-label', 'Close');
    close.append(icon('x'));
    close.addEventListener('click', closeOptions);
    optionsHead.replaceChildren(img(e), name, close);
    optionsBox.setAttribute('aria-label', `${e.name} options`);

    const view = document.createElement('ExtensionOptions') as ExtensionOptionsElement;
    view.id = 'ext-options-view';
    view.style.width = `${OPTIONS_MIN_WIDTH}px`;
    view.style.height = '120px';
    view.onclose = closeOptions;  // the page's own window.close()
    view.onpreferredsizechanged = size => {
      const maxHeight = Math.min(0.9 * window.innerHeight, OPTIONS_MAX_HEIGHT) - optionsHead.offsetHeight;
      const maxWidth = 0.9 * window.innerWidth;
      view.style.width = `${Math.min(maxWidth, Math.max(OPTIONS_MIN_WIDTH, size.width))}px`;
      view.style.height = `${Math.min(maxHeight, size.height)}px`;
      optionsBox.classList.add('sized');
    };
    view.extension = e.id;
    optionsView = view;
    optionsBody.replaceChildren(view);
    optionsLayer.hidden = false;
    optionsBox.focus();
    // Shown once it has its size; a page that never says still shows.
    optionsShowTimer = setTimeout(() => optionsBox.classList.add('sized'), 1500);
  };
  // Opened from elsewhere -- the panel, the search bar, the extension itself
  // -- the window comes up on "extensions/<id>/options".
  let optionsWanted = '';
  const openWantedOptions = () => {
    const e = extensions.find(x => x.id === optionsWanted);
    if (e && enabled(e)) {
      optionsWanted = '';
      openOptions(e);
    }
  };
  optionsLayer.addEventListener('click', ev => {
    if (ev.target === optionsLayer) {
      closeOptions();
    }
  });
  document.addEventListener('keydown', ev => {
    if (optionsFor && ev.key === 'Escape') {
      ev.preventDefault();
      closeOptions();
    }
  });

  // --- keeping up -------------------------------------------------------------
  const refresh = async () => {
    // How the store stands, too: an extension more or less counts for it.
    sendWithPromise<WebstoreState>('getLoaferWebstoreState').then(drawStore);
    extensions = await dp.getExtensionsInfo({includeDisabled: true, includeTerminated: true});
    drawList();
    if (shown) {
      drawDetails();
    }
    drawSites();
    if (optionsWanted) {
      openWantedOptions();
    }
    // Gone, or turned off, while its options showed.
    const showing = extensions.find(x => x.id === optionsFor);
    if (optionsFor && (!showing || !enabled(showing))) {
      closeOptions();
    }
  };
  dp.onItemStateChanged.addListener(() => refresh());
  loadNever();
  const drawProfile = (p: chrome.developerPrivate.ProfileInfo) => {
    devToggle.set(p.inDeveloperMode);
    devToggle.el.disabled = p.isDeveloperModeControlledByPolicy;
    devToolsRow.hidden = !p.inDeveloperMode;
    loadButton.disabled = !p.canLoadUnpacked;
  };
  dp.onProfileStateChanged.addListener(drawProfile);
  dp.getProfileConfiguration().then(drawProfile);
  refresh();

  // A .crx or a folder dropped here installs, as on Chromium's page.
  page.addEventListener('dragenter', ev => {
    if (ev.dataTransfer?.types.includes('Files')) {
      dp.notifyDragInstallInProgress();
    }
  });
  page.addEventListener('dragover', ev => {
    if (ev.dataTransfer?.types.includes('Files')) {
      ev.preventDefault();
    }
  });
  page.addEventListener('drop', ev => {
    if (ev.dataTransfer?.types.includes('Files')) {
      ev.preventDefault();
      dp.installDroppedFile().catch(() => {});
    }
  });

  return {
    page,
    route: (sub: string) => {
      // "<id>", or "<id>/options" for its embedded options (LOAF-203).
      const [id = '', what] = sub.split('/');
      optionsWanted = what === 'options' ? id : '';
      if (!optionsWanted) {
        closeOptions();
      }
      if (sub === 'sites') {
        openSites();
      } else if (!sub) {
        closeSites();
        closeDetails();
      } else if (extensions.some(e => e.id === id)) {
        openDetails(id);
        if (optionsWanted) {
          openWantedOptions();
        }
      } else {
        // Not listed yet: once the list is in.
        shown = id;
        refresh();
      }
    },
  };
}
