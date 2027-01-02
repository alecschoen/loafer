// Sync between your devices (LOAF-209, LOAF-428): in Your data, above
// Export. Directly between your own Loafers, end-to-end encrypted, through
// a meeting point you run yourself (server/sync/, docs/sync-server.md), or
// on the home network. Loafer ships with none: with none set this only
// explains and asks for one, and nothing connects. The browser's side:
// loafer::sync::SyncService.
//
// Laid out as the maintainer picked (LOAF-436, "B"): a short card -- the switch and
// status, the paired devices with what their last sync brought, pairing,
// the buttons -- and two pages of their own: "What syncs" and "Meeting
// point and home network". Pairing ends by choosing whose setup to keep,
// with what each choice changes listed first (LOAF-433).
import {isWindows} from 'chrome://resources/js/platform.js';

import {callbackRouter, handler} from '../browser_proxy.js';
import type {SyncDevice, SyncSetupChoice, SyncState} from '../loafer_settings.mojom-webui.js';
import {button, card, confirmDialog, el, heading, icon, note, row, toggleRow} from '../rows.js';
import type {Toggle} from '../rows.js';

// On Windows its firewall asks once whether Loafer may listen on the
// network, and a home network Windows calls Public blocks it (LOAF-477).
const FIREWALL_NOTE = isWindows ?
    ' Windows asks once whether Loafer may use the network: allow it, and have Windows treat your home network as Private.' :
    '';

// Each part of "What syncs", in its group: those with a switch, then what
// only ever gets stronger, then what stays on each device.
const PARTS: Array<{name: string, label: string, sub: string, under?: string}> = [
  {name: 'spaces', label: 'Spaces, pins and folders', sub: 'With their icons, names and colours, and your profiles.'},
  {name: 'favorites', label: 'Favourites', sub: 'Shared or each profile\'s own, as set in Profiles.'},
  {name: 'settings', label: 'Look, shortcuts and search', sub: 'The newest change wins, on whichever device it was made.'},
  {name: 'sites', label: 'Site settings', sub: 'Blocks sync; allowances stay on the device that chose them.'},
  {name: 'tabs', label: 'Open tabs', sub: 'Listed in the command bar\'s @tabs under each device, opened here as a copy.'},
  {name: 'sametabs', under: 'tabs', label: 'The same open tabs on every device',
   sub: 'A tab opened on one opens on the others, in the same space, asleep until you click it. Closed on one, it closes on the others. On both devices for it to mirror.'},
  {name: 'extensions', label: 'Extensions', sub: 'Arrive as suggestions, never installed by themselves.'},
  {name: 'history', label: 'History', sub: 'Visits and their deletions. The most personal part: off to start.'},
];
const STRONGER = [
  ['Ad and tracker blocker', 'On anywhere, on everywhere; off stays where you did it.'],
  ['Third-party cookies, secure DNS', 'Blocked and on sync; allowed and off don\'t.'],
  ['Secure connections, Do Not Track', 'The stronger choice reaches every device.'],
  ['Clear on quit', 'On syncs. The sites you keep arrive in Privacy for you to keep too.'],
  ['Sites you block', 'A site blocked from your camera or notifications.'],
];
const LOCAL = [
  ['Space around the page, sidebar width', 'Screens differ.'],
  ['On startup, downloads', 'Each computer\'s own.'],
  ['Performance', 'Memory Saver and unloading suit the machine.'],
  ['Languages and spell check', 'Dictionaries come from each system.'],
  ['Widevine, the Web Store, passwords, autofill', 'Never synced.'],
];

function ago(ms: number): string {
  if (!ms) {
    return 'not synced yet';
  }
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) {
    return 'synced just now';
  }
  const m = Math.round(s / 60);
  if (m < 60) {
    return `synced ${m} minute${m === 1 ? '' : 's'} ago`;
  }
  const h = Math.round(m / 60);
  if (h < 48) {
    return `synced ${h} hour${h === 1 ? '' : 's'} ago`;
  }
  return `synced ${new Date(ms).toLocaleDateString()}`;
}

// What a sync brought, in a few words: "2 spaces and 1 setting changed".
function summary(got: string[]): string {
  const counts = new Map<string, number>();
  for (const g of got) {
    const what = g.slice(1);
    const kind = what.startsWith('Space') ? 'space' : what.startsWith('Pin') ? 'pin' :
        what.startsWith('Folder') ? 'folder' : what.startsWith('Favourite') ? 'favourite' :
        what.startsWith('Profile') || what.startsWith('The default') ? 'profile' :
        /blocked site/.test(what) ? 'blocked site' : 'setting';
    const n = kind === 'blocked site' ? parseInt(what, 10) || 1 : 1;
    counts.set(kind, (counts.get(kind) || 0) + n);
  }
  const parts = [...counts].map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`);
  if (!parts.length) {
    return 'nothing new';
  }
  const last = parts.pop()!;
  return `${parts.length ? parts.join(', ') + ' and ' : ''}${last} changed`;
}

const SIGNS: Record<string, string> = {'+': '+', '-': '−', '~': '→', '=': '='};

function input(id: string, type: string, placeholder: string): HTMLInputElement {
  const i = el('input', 'field');
  i.id = id;
  i.type = type;
  i.placeholder = placeholder;
  i.spellcheck = false;
  i.autocomplete = 'off';
  return i;
}

function host(server: string): string {
  return server.replace(/^wss?:\/\//, '').replace(/\/v1\/ws$/, '');
}

export function buildSync(): HTMLElement {
  const wrap = el('div');
  wrap.id = 'sync';
  let state: SyncState|null = null;
  // Editing the meeting point: the default with none set, or after Change.
  let editing = false;
  // Typing a pairing code, before it is sent.
  let entering = false;
  // The device rows opened to show what their last sync brought.
  const opened = new Set<string>();
  // Pairing's setup choice, while choosing.
  let choice = 'theirs';

  const indexView = el('div', 'view');
  const partsView = el('div', 'view');
  partsView.id = 'sync-parts-view';
  const connView = el('div', 'view');
  connView.id = 'sync-conn-view';
  wrap.append(indexView, partsView, connView);
  // A page of its own: the rest of Your data steps aside while it shows.
  const show = (v: HTMLElement) => {
    for (const x of [indexView, partsView, connView]) {
      x.hidden = x !== v;
    }
    for (const sibling of wrap.parentElement ? [...wrap.parentElement.children] : []) {
      if (sibling !== wrap) {
        (sibling as HTMLElement).classList.toggle('sync-aside', v !== indexView);
      }
    }
    document.querySelector('.scroll')?.scrollTo(0, 0);
  };
  const back = (id: string) => {
    const b = el('button', 'back');
    b.id = id;
    b.append(icon('back'), document.createTextNode('Your data'));
    b.addEventListener('click', () => show(indexView));
    return b;
  };

  // --- not set up: a meeting point, or the home network ------------------------
  const server = input('sync-server', 'text', 'sync.example.com');
  const password = input('sync-password', 'password', 'Set when the server was set up');
  const setupError = note('');
  setupError.id = 'sync-setup-error';
  setupError.hidden = true;
  const connect = button('Connect', async () => {
    connect.disabled = true;
    const {error} = await handler.setSyncServer(server.value, password.value);
    connect.disabled = false;
    setupError.textContent = error;
    setupError.hidden = !error;
    if (!error) {
      editing = false;
      password.value = '';
      draw();
    }
  }, 'sync-connect');
  const setupRow = row({
    label: 'Sync between your devices',
    sub: 'Directly between your Loafers, end-to-end encrypted. To sync away from home, ' +
         'Loafer needs a meeting point: a small server you run yourself, which only sees that ' +
         'your devices connect, never what they sync. Its guide is docs/sync-server.md in ' +
         'Loafer\'s source.',
    keywords: 'sync devices laptop meeting point server pair',
    control: connect, id: 'sync-setup'});
  const fields = el('div', 'data-inputs');
  fields.append(server, password);
  setupRow.querySelector('.row-text')!.append(fields);
  const lanOnlyRow = row({
    label: 'Or only on your home network',
    sub: 'Your devices find each other on this network, directly, with no meeting point. ' +
         'Away from home they wait until they\'re back.' + FIREWALL_NOTE,
    control: button('Use the home network', async () => {
      if (!state?.lan) {
        await handler.setSyncLan(true);
      }
      editing = false;
      show(indexView);
      draw();
    }, 'sync-lan-only'),
    id: 'sync-lan-only-row'});
  const lanOnly = lanOnlyRow.querySelector<HTMLButtonElement>('#sync-lan-only')!;
  const stopRow = row({label: 'Stop using this meeting point',
                       sub: 'Your paired devices stay paired, for when you set one again.',
                       control: button('Stop', async () => {
                         await handler.setSyncServer('', '');
                         editing = false;
                         show(indexView);
                         draw();
                       }, 'sync-stop'),
                       id: 'sync-stop-row'});
  const setupCard = card(setupRow, lanOnlyRow);
  setupCard.id = 'sync-setup-card';

  // --- the card ------------------------------------------------------------------------
  const {row: enabledRow, toggle: enabledToggle} = toggleRow(
      {id: 'sync-enabled', noBarFlip: true, label: 'Sync between your devices', sub: ' '},
      on => handler.setSyncEnabled(on));
  enabledRow.classList.add('sync-head');
  const status = enabledRow.querySelector<HTMLElement>('.row-sub')!;
  status.id = 'sync-status';

  const devices = el('div');
  devices.id = 'sync-devices';

  // Pairing, in the card where the devices are.
  const pairing = el('div', 'sync-pairing');
  pairing.id = 'sync-pairing';
  const pairTitle = el('div', 'row-label');
  const pairSub = el('div', 'row-sub');
  const pairBig = el('div', 'sync-big');
  pairBig.id = 'sync-pair-big';
  const codeInput = input('sync-code-input', 'text', 'maple-river-42');
  const choices = el('div', 'sync-choices');
  choices.id = 'sync-choices';
  choices.setAttribute('role', 'radiogroup');
  const preview = el('div', 'sync-preview');
  preview.id = 'sync-setup-preview';
  // Read just before the click (LOAF-639).
  const pairHint = el('div', 'row-label');
  pairHint.id = 'sync-pair-hint';
  pairHint.textContent = 'No digits on your other device? Then click They don\'t match.';
  const pairButtons = el('div', 'sync-actions');
  const codeGo = button('Pair', () => {
    entering = false;
    handler.enterSyncPairingCode(codeInput.value);
  }, 'sync-code-go');
  codeInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      codeGo.click();
    }
  });
  const match = button('They match', () => handler.confirmSyncPairing(true), 'sync-match');
  const noMatch = button('They don\'t match', () => handler.confirmSyncPairing(false), 'sync-nomatch');
  const cancel = button('Cancel', () => {
    entering = false;
    handler.cancelSyncPairing();
    draw();
  }, 'sync-cancel');
  const setupGo = button('', () => handler.chooseSyncSetup(choice), 'sync-setup-go');
  setupGo.classList.add('primary');
  pairing.append(pairTitle, pairSub, pairBig, codeInput, choices, preview, pairHint, pairButtons);

  const pair = button('+ Pair a device', () => {
    entering = false;
    handler.startSyncPairing();
  }, 'sync-pair');
  pair.classList.add('primary');
  const enterCode = button('Enter a code', () => {
    entering = true;
    codeInput.value = '';
    draw();
    codeInput.focus();
  }, 'sync-enter-code');
  const syncNow = button('Sync now', () => handler.syncNow(), 'sync-now');
  const actions = el('div', 'sync-actions sync-buttons');
  const spacer = el('div', 'sync-spacer');
  actions.append(pair, enterCode, spacer, syncNow);

  const undoRow = row({label: '', sub: 'Undo puts back this device\'s spaces, favourites and settings as they were. Until tomorrow.',
                       control: button('Undo', () => handler.undoSyncSetup(), 'sync-undo'),
                       id: 'sync-undo-row'});
  const undoLabel = undoRow.querySelector<HTMLElement>('.row-label')!;

  const partsRow = row({label: 'What syncs', sub: ' ', id: 'sync-open-parts', onClick: () => show(partsView)});
  const partsSub = partsRow.querySelector<HTMLElement>('.row-sub')!;
  const connRow = row({label: 'Meeting point and home network', sub: ' ', id: 'sync-open-connection',
                       onClick: () => show(connView)});
  const connSub = connRow.querySelector<HTMLElement>('.row-sub')!;

  const onCard = card(enabledRow, devices, pairing, actions, undoRow, partsRow, connRow);
  onCard.id = 'sync-card';
  indexView.append(setupCard, setupError, onCard);

  // --- What syncs ----------------------------------------------------------------------
  const partToggles = new Map<string, Toggle>();
  const partRowsByName = new Map<string, HTMLElement>();
  const partRows = PARTS.map(p => {
    const {row: r, toggle: t} = toggleRow(
        {id: `sync-part-${p.name}`, noBarFlip: true, label: p.label, sub: p.sub},
        on => handler.setSyncPart(p.name, on));
    if (p.under) {
      r.classList.add('sync-part-under');
    }
    partToggles.set(p.name, t);
    partRowsByName.set(p.name, r);
    return r;
  });
  const textRows = (list: string[][]) => list.map(([label, sub]) => row({label: label!, sub: sub!}));
  const strongerNote = note('Turned on or blocked on any device, on every device. Turned off or allowed: only where you did it.');
  const localNote = note('Each computer is different.');
  partsView.append(back('sync-parts-back'), heading('What syncs'), card(...partRows),
                   heading('Only towards stronger'), strongerNote, card(...textRows(STRONGER)),
                   heading('Stays on this device'), localNote, card(...textRows(LOCAL)));

  // --- Meeting point and home network ----------------------------------------------------
  const change = button('Change', () => {
    editing = true;
    server.value = state?.configured ? host(state.server) : '';
    show(indexView);
    draw();
    server.focus();
  }, 'sync-change');
  const serverRow = row({label: ' ', sub: ' ', control: change, id: 'sync-server-row'});
  const serverLabel = serverRow.querySelector<HTMLElement>('.row-label')!;
  const serverSub = serverRow.querySelector<HTMLElement>('.row-sub')!;
  const {row: lanRow, toggle: lanToggle} = toggleRow(
      {id: 'sync-lan', noBarFlip: true, label: 'On your home network',
       sub: 'Also find your devices on this network directly, without the meeting point.' +
           FIREWALL_NOTE},
      on => handler.setSyncLan(on));
  const name = input('sync-name', 'text', '');
  name.addEventListener('change', () => handler.setSyncDeviceName(name.value));
  const nameRow = row({label: 'This device\'s name',
                       sub: 'How your other devices list it.', id: 'sync-name-row'});
  nameRow.querySelector('.row-text')!.append(name);
  connView.append(back('sync-conn-back'), heading('Meeting point and home network'),
                  card(serverRow, stopRow), card(lanRow, nameRow));

  // --- drawing -------------------------------------------------------------------------
  const deviceRow = (d: SyncDevice): HTMLElement => {
    const remove = button('Remove', async () => {
      if (await confirmDialog({
            id: 'sync-remove-dialog', title: `Remove ${d.name}?`,
            body: `It stops syncing with this Loafer at once. To sync again, pair it again.`,
            confirm: 'Remove'})) {
        handler.removeSyncDevice(d.key);
      }
    });
    const what = d.gotTime ? ` · ${summary(d.got)}` : '';
    const r = row({label: d.name || 'A device',
                   sub: (d.online ? 'Online · ' : '') + ago(d.lastSync) + what, control: remove});
    r.classList.add('sync-device');
    r.dataset['key'] = d.key;
    const wrapRow = el('div', 'sync-device-wrap');
    wrapRow.append(r);
    if (d.got.length) {
      const sub = r.querySelector<HTMLElement>('.row-sub')!;
      const more = el('button', 'sync-more');
      more.textContent = opened.has(d.key) ? 'Hide' : 'Show what';
      more.setAttribute('aria-expanded', String(opened.has(d.key)));
      more.addEventListener('click', e => {
        e.stopPropagation();
        if (opened.has(d.key)) {
          opened.delete(d.key);
        } else {
          opened.add(d.key);
        }
        draw();
      });
      sub.append(' ', more);
      if (opened.has(d.key)) {
        const list = el('div', 'sync-got');
        list.append(el('div', 'sync-got-head', `From ${d.name || 'it'}, ${ago(d.gotTime).replace('synced ', '')}`));
        for (const g of d.got) {
          const line = el('div', 'sync-got-line');
          line.append(el('span', 'sync-sign', SIGNS[g[0]!] ?? ''), el('span', '', g.slice(1)));
          list.append(line);
        }
        wrapRow.append(list);
      }
    }
    return wrapRow;
  };

  const drawChoices = (list: SyncSetupChoice[]) => {
    choices.replaceChildren(...list.map(c => {
      const b = el('button', 'sync-choice');
      b.dataset['id'] = c.id;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(c.id === choice));
      b.classList.toggle('on', c.id === choice);
      const t = el('span', 'sync-choice-title');
      t.append(el('span', 'radio' + (c.id === choice ? ' on' : '')), document.createTextNode(c.title));
      b.append(t, el('span', 'sync-choice-sub', c.sub));
      b.addEventListener('click', () => {
        choice = c.id;
        draw();
      });
      return b;
    }));
    const chosen = list.find(c => c.id === choice) || list[0];
    preview.replaceChildren();
    if (!chosen) {
      return;
    }
    preview.append(el('div', 'sync-preview-head',
                      chosen.id === 'mine' ? `What changes on ${state?.pairingPeer || 'the other device'}` :
                                             'What changes on this device'));
    for (const g of chosen.groups) {
      const group = el('div', 'sync-preview-group');
      group.append(el('div', 'sync-preview-title', g.title));
      const items = el('div', 'sync-preview-items');
      for (const i of g.items) {
        const line = el('div', 'sync-preview-line');
        line.dataset['sign'] = i.sign;
        line.append(el('span', 'sync-sign', SIGNS[i.sign] ?? ''), el('span', '', i.text));
        items.append(line);
      }
      group.append(items);
      preview.append(group);
    }
    setupGo.textContent = chosen.id === 'both' ? 'Combine both' :
        chosen.id === 'mine' ? 'Use this device\'s setup' : `Use ${state?.pairingPeer || 'its'}'s setup`;
  };

  const draw = () => {
    const s = state;
    if (!s) {
      return;
    }
    const setUp = (s.configured || s.lan) && !editing;
    setupCard.hidden = setUp;
    lanOnlyRow.hidden = s.configured;
    lanOnly.textContent = s.lan ? 'Keep the home network only' : 'Use the home network';
    onCard.hidden = !setUp;
    stopRow.hidden = !s.configured;
    if (!setUp) {
      return;
    }
    enabledToggle.set(s.enabled);
    const home = s.lan && s.lanRunning;
    status.textContent = !s.enabled ? 'Off: nothing connects.' :
        s.lan && s.lanError ? s.lanError :
        !s.configured ? (home ? 'On your home network.' : 'Starting on your home network…') :
        s.connected ? (home ? `Connected to ${host(s.server)}, and on your home network.` :
                              `Connected to ${host(s.server)}.`) :
        s.error || `Connecting to ${host(s.server)}…`;
    // The meeting point's page.
    serverLabel.textContent = s.configured ? host(s.server) : 'No meeting point: home network only';
    serverSub.textContent = s.configured ?
        (s.connected ? 'Connected · it only sees that your devices connect' : s.error || 'Connecting…') :
        'Set one to sync away from home too.';
    change.textContent = s.configured ? 'Change' : 'Set one';
    lanToggle.set(s.lan);
    if (document.activeElement !== name) {
      name.value = s.deviceName;
    }
    connSub.textContent = (s.configured ? host(s.server) : 'No meeting point') +
        ` · home network ${s.lan ? 'on' : 'off'} · this device is “${s.deviceName}”`;
    // What syncs.
    for (const p of s.parts) {
      partToggles.get(p.name)?.set(p.on);
    }
    // A part that rides on another shows while that one is on.
    for (const p of PARTS) {
      const r = partRowsByName.get(p.name);
      if (p.under && r) {
        r.hidden = !s.parts.find(q => q.name === p.under)?.on;
      }
    }
    const on = s.parts.filter(p => p.on).length;
    partsSub.textContent = `${on} of ${s.parts.length} on: ` +
        PARTS.filter(p => s.parts.find(q => q.name === p.name)?.on).map(p => p.label.toLowerCase()).join(', ');
    // Devices.
    devices.replaceChildren(...s.devices.map(deviceRow));
    if (!s.devices.length) {
      const none = row({label: 'No devices paired yet',
                        sub: s.configured ? 'Pair one: both need this meeting point.' :
                                            'Pair one: both need home-network sync on, on this network.'});
      none.classList.add('sync-none');
      devices.append(none);
    }
    const reachable = s.connected || home;
    pair.disabled = !reachable;
    enterCode.disabled = !reachable;
    syncNow.hidden = !s.devices.length;
    syncNow.disabled = !s.devices.some(d => d.online);
    undoRow.hidden = !s.undoAvailable;
    undoLabel.textContent = `This device took ${s.undoDevice || 'another device'}'s setup`;
    // Pairing.
    const stage = entering ? 'enter' : s.pairingStage;
    pairing.hidden = !stage;
    pairing.dataset['stage'] = stage;
    codeInput.hidden = stage !== 'enter';
    pairBig.hidden = stage !== 'code' && stage !== 'compare';
    pairHint.hidden = stage !== 'compare';
    choices.hidden = stage !== 'setup' || !s.setupChoices.length;
    preview.hidden = choices.hidden;
    actions.hidden = !!stage && stage !== 'done' && stage !== 'failed';
    pairButtons.replaceChildren();
    switch (stage) {
      case 'enter':
        pairTitle.textContent = 'Enter a pairing code';
        pairSub.textContent = 'Type the code your other Loafer shows. Both must use the same meeting point, or the same network.';
        pairButtons.append(cancel, codeGo);
        break;
      case 'code':
        pairTitle.textContent = 'Pair a device';
        pairSub.textContent = 'On your other Loafer, open Settings › Your data, choose “Enter a code”, ' +
                              'and type this. It works once, for 5 minutes.';
        pairBig.textContent = s.pairingCode;
        pairButtons.append(cancel);
        break;
      case 'joining':
        pairTitle.textContent = 'Pairing…';
        pairSub.textContent = 'Finding the device showing that code.';
        pairButtons.append(cancel);
        break;
      case 'compare':
        pairTitle.textContent = `Do these match on ${s.pairingPeer}?`;
        pairSub.textContent = 'Both screens show six digits made from both devices\' keys. ' +
                              'If they match, nothing is in between.';
        pairBig.textContent = s.pairingDigits;
        pairButtons.append(noMatch, match);
        break;
      case 'waiting':
        pairTitle.textContent = `Waiting for ${s.pairingPeer}…`;
        pairSub.textContent = 'Confirm on the other device too.';
        pairButtons.append(cancel);
        break;
      case 'setup':
        pairTitle.textContent = `Paired with ${s.pairingPeer}. Which setup do you keep?`;
        if (!s.setupChoices.length) {
          pairSub.textContent = `Getting ${s.pairingPeer}'s setup…`;
          break;
        }
        pairSub.textContent = 'Nothing has synced yet. After this, a change on either device reaches the other.';
        if (!s.setupChoices.some(c => c.id === choice)) {
          choice = 'theirs';
        }
        drawChoices(s.setupChoices);
        pairButtons.append(setupGo);
        break;
      case 'setup-wait':
        pairTitle.textContent = `Paired with ${s.pairingPeer}.`;
        pairSub.textContent = `Waiting for ${s.pairingPeer} to choose whose setup to keep…`;
        break;
      case 'done':
        pairTitle.textContent = `Paired with ${s.pairingPeer || 'your device'}.`;
        pairSub.textContent = 'They sync whenever both are on.';
        break;
      case 'failed':
        pairTitle.textContent = 'Not paired';
        pairSub.textContent = s.pairingError;
        break;
    }
  };

  callbackRouter.onSyncStateChanged.addListener((s: SyncState) => {
    state = s;
    draw();
  });
  handler.getSyncState().then(({state: s}) => {
    state = s;
    editing = !s.configured && !s.lan;
    draw();
  });
  show(indexView);
  return wrap;
}
