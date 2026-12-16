// Safety check's local parts, in Site settings (LOAF-290), through
// Chromium's SafetyHubHandler as its Safety check page reaches them:
//
// - the permissions Loafer took back from sites not visited for a while
//   (Chromium's unused-site revocation, on by default, checked daily) --
//   Chromium says so in its app menu, which Loafer keeps behind More…, so
//   without this it happened unseen -- with "Allow again", "Got it", Undo,
//   and the switch for it.
//
// Its notification review (sites sending many notifications) went with
// Chromium 158, which no longer has it on desktop (LOAF-482). Extensions
// review (it needs the Web Store's data) and password check (the Password
// Manager's own checkup) are left out.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, el, heading, note, row, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

const REVOCATION_PREF = 'safety_hub.unused_site_permissions_revocation.enabled';

// SafetyHubHandler's entry for a site whose permissions were taken back.
interface Revoked {
  origin: string;
  permissions: Array<{type: string, settingValue: unknown}>;
  expiration: string;
  lifetime: string;
  revocationType?: number;
}

function siteName(origin: string): string {
  try {
    return new URL(origin).hostname.replace(/^www\./, '') || origin;
  } catch {
    return origin;
  }
}

// A line with what was just done and Undo, until the next change.
function undoLine(id: string): {el: HTMLElement, show: (text: string, undo: () => void) => void} {
  const line = el('div', 'undo-line');
  line.id = id;
  line.hidden = true;
  const text = el('span');
  let onUndo = () => {};
  const b = button('Undo', () => {
    line.hidden = true;
    onUndo();
  }, `${id}-undo`);
  line.append(text, b);
  return {el: line, show: (t, undo) => {
    text.textContent = t;
    onUndo = undo;
    line.hidden = false;
  }};
}

// The block at the top of Site settings' index. |labelFor| names a
// permission ("media-stream-camera" -> "Camera"); |openSite| opens a site's
// own page in Site settings.
export function revokedBlock(labelFor: (type: string) => string,
                             openSite: (origin: string) => void): HTMLElement {
  const block = el('div');
  block.id = 'site-revoked';
  const list = card();
  list.id = 'site-revoked-list';
  const undo = undoLine('site-revoked-undo');
  let current: Revoked[] = [];
  const gotIt = button('Got it', () => {
    const before = current;
    send('acknowledgeRevokedUnusedSitePermissionsList');
    undo.show('The list is cleared. The permissions stay taken back.',
              () => send('undoAcknowledgeRevokedUnusedSitePermissionsList', [before]));
  }, 'site-revoked-ack');
  const listHead = heading('Permissions Loafer took back');
  const listNote = note('From sites you haven\'t visited for a while. Allow them again if you still use the site.');
  const ackRow = row({label: 'Clear this list', control: gotIt, keywords: 'unused sites permissions revoked'});
  const ackCard = card(ackRow);
  const {row: switchRow, toggle} = toggleRow(
      {id: 'site-revocation', label: 'Take back permissions from sites you don\'t use',
       sub: 'After about two months without a visit, a site loses the permissions you gave it.',
       keywords: 'unused sites permissions revoke remove automatically safety check'},
      on => setPref(REVOCATION_PREF, on));
  watchPref(REVOCATION_PREF, p => {
    toggle.set(Boolean(p.value));
    toggle.el.disabled = isLocked(p);
  });
  const draw = (entries: Revoked[]) => {
    current = entries;
    list.replaceChildren(...entries.map(e => {
      const what = e.permissions.map(p => labelFor(p.type)).join(', ');
      const again = button('Allow again', () => {
        send('allowPermissionsAgainForUnusedSite', [e.origin]);
        undo.show(`${siteName(e.origin)} has its permissions again.`,
                  () => send('undoAllowPermissionsAgainForUnusedSite', [e]));
      });
      again.classList.add('site-revoked-allow');
      const r = row({label: siteName(e.origin), sub: what, control: again,
                     keywords: 'unused site permissions revoked', onClick: () => openSite(e.origin)});
      r.classList.add('site-revoked');
      r.dataset['origin'] = e.origin;
      return r;
    }));
    const any = entries.length > 0;
    for (const x of [listHead, listNote, list, ackCard]) {
      x.hidden = !any;
    }
  };
  block.append(listHead, listNote, undo.el, list, ackCard, card(switchRow));
  draw([]);
  addWebUiListener('unused-permission-review-list-maybe-changed', draw);
  sendWithPromise<Revoked[]>('getRevokedUnusedSitePermissionsList').then(draw);
  return block;
}
