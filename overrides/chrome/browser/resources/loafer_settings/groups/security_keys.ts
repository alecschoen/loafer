// Security keys (LOAF-287), in Privacy under Certificates: a hardware
// key's PIN, its fingerprints, the sign-in data stored on it, and its
// reset -- through Chromium's four SecurityKeys*Handler, as its page
// reaches them (USB, the browser-wide HID binder; nothing per page).
//
// Each dialog walks the key's steps one screen at a time. Two traps:
// - a new PIN Chromium's ValidatePIN turns down hits a CHECK and takes the
//   browser down, so the same rules are checked here first;
// - the handlers DCHECK their order and allow one call at a time, so each
//   dialog sends strictly in sequence and closes its handler when it goes.
import {addWebUiListener, send, sendWithPromise} from '../chromium_handlers.js';
import {button, card, confirmDialog, el, heading, iconButton, note, row} from '../rows.js';

// CTAP2 status codes the screens tell apart.
const ERR_INVALID_COMMAND = 0x01;  // no PIN / no reset on this key
const ERR_NOT_ALLOWED = 0x30;      // reset later than seconds after plug-in
const ERR_PIN_INVALID = 0x31;
const ERR_PIN_BLOCKED = 0x32;
const ERR_PIN_AUTH_BLOCKED = 0x34; // too many tries: take it out and back
const ERR_KEEPALIVE_CANCEL = 0x2D;
const ERR_FP_DATABASE_FULL = 0x17;

const MAX_PIN_BYTES = 63;

// The handlers' events, listened to once (a bubble page lives on): each
// goes to the dialog open now, if any.
let onCredentialsFinished: ((message: string) => void)|null = null;
let onBioError: ((message: string) => void)|null = null;
let onBioStatus: ((st: {status: number, remaining: number}) => void)|null = null;
addWebUiListener('security-keys-credential-management-finished', (m: string) => onCredentialsFinished?.(m));
addWebUiListener('security-keys-bio-enroll-error', (m: string) => onBioError?.(m));
addWebUiListener('security-keys-bio-enroll-status',
                 (st: {status: number, remaining: number}) => onBioStatus?.(st));

// A step dialog: a title, a body replaced per screen, its buttons.
interface Steps {
  body: HTMLElement;
  bar: HTMLElement;
  show: (nodes: HTMLElement[], buttons: HTMLButtonElement[]) => void;
  close: () => void;
}

function stepDialog(id: string, title: string, onClose: () => void): Steps {
  const shade = el('div', 'dialog-shade');
  shade.id = id;
  const box = el('div', 'dialog dialog-wide');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const body = el('div', 'sk-body');
  const bar = el('div', 'dialog-buttons');
  box.append(el('h3', 'dialog-title', title), body, bar);
  shade.append(box);
  let open = true;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const close = () => {
    if (!open) {
      return;
    }
    open = false;
    document.removeEventListener('keydown', onKey, true);
    shade.remove();
    onClose();
  };
  document.addEventListener('keydown', onKey, true);
  (document.getElementById('win') || document.body).append(shade);
  return {
    body, bar, close,
    show: (nodes, buttons) => {
      if (!open) {
        return;
      }
      body.replaceChildren(...nodes);
      bar.replaceChildren(...buttons);
      body.querySelector('input')?.focus();
    },
  };
}

function text(t: string, cls = 'dialog-body'): HTMLElement {
  return el('p', cls, t);
}

// The first screen of every flow: Chromium waits for a touch.
function touchScreen(s: Steps, cancelId: string): void {
  const spin = el('div', 'sk-touch');
  spin.id = 'sk-touch';
  s.show([spin, text('Insert your security key, and touch it.')],
         [button('Cancel', () => s.close(), cancelId)]);
}

function pinField(id: string, label: string): {wrap: HTMLElement, input: HTMLInputElement, hint: HTMLElement} {
  const wrap = el('label', 'se-field');
  const input = el('input', 'field');
  input.id = id;
  input.type = 'password';
  input.autocomplete = 'off';
  const hint = el('span', 'se-hint');
  wrap.append(el('span', 'se-label', label), input, hint);
  return {wrap, input, hint};
}

// ValidatePIN's rules (device/fido/pin.cc), checked before sending: at
// least |min| characters, at most 63 bytes. A PIN they'd refuse would hit
// a CHECK in the handler.
function pinProblem(pin: string, min: number): string {
  if ([...pin].length < min) {
    return `At least ${min} characters.`;
  }
  if (new TextEncoder().encode(pin).length > MAX_PIN_BYTES) {
    return 'Too long.';
  }
  return '';
}

function triesLeft(retries: number|null|undefined): string {
  return typeof retries === 'number' && retries < 3 ?
      ` ${retries === 1 ? 'One try' : `${retries} tries`} left before the key locks.` : '';
}

function keyError(code: number): string {
  switch (code) {
    case ERR_INVALID_COMMAND:
      return 'This security key can\'t do that.';
    case ERR_PIN_BLOCKED:
      return 'This security key is locked: too many wrong PINs. Reset it to use it again; that removes everything on it.';
    case ERR_PIN_AUTH_BLOCKED:
      return 'Too many wrong PINs for now. Take the key out, put it back, and try again.';
    default:
      return `Something went wrong with the security key (error ${code}).`;
  }
}

// --- PIN ------------------------------------------------------------------------
interface StartPin {
  done: boolean;
  error: number|null;
  currentMinPinLength?: number;
  newMinPinLength?: number;
  retries?: number|null;
}

function pinDialog() {
  let pending = true;
  const s = stepDialog('sk-pin-dialog', 'Security key PIN', () => send('securityKeyPINClose'));
  const end = (message: string) => s.show([text(message)], [button('Done', () => s.close(), 'sk-pin-done')]);
  const prompt = (st: StartPin, error = '') => {
    const changing = typeof st.retries === 'number';
    const current = pinField('sk-pin-current', 'Current PIN');
    const fresh = pinField('sk-pin-new', 'New PIN');
    const again = pinField('sk-pin-confirm', 'New PIN, again');
    const save = button(changing ? 'Change PIN' : 'Set PIN', () => void submit(), 'sk-pin-save');
    save.classList.add('primary');
    const minNew = st.newMinPinLength || 4;
    const check = () => {
      const problem = fresh.input.value ? pinProblem(fresh.input.value, minNew) : '';
      fresh.hint.textContent = problem;
      fresh.wrap.classList.toggle('invalid', !!problem);
      const mismatch = !!again.input.value && again.input.value !== fresh.input.value;
      again.hint.textContent = mismatch ? 'The two don\'t match.' : '';
      again.wrap.classList.toggle('invalid', mismatch);
      const same = changing && !!fresh.input.value && fresh.input.value === current.input.value;
      if (same && !problem) {
        fresh.hint.textContent = 'The same as the current PIN.';
      }
      save.disabled = !fresh.input.value || !!problem || again.input.value !== fresh.input.value || same ||
                      (changing && !current.input.value);
    };
    for (const f of [current, fresh, again]) {
      f.input.addEventListener('input', check);
      f.input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !save.disabled) {
          void submit();
        }
      });
    }
    if (error) {
      current.hint.textContent = error;
      current.wrap.classList.add('invalid');
    }
    const submit = async () => {
      if (save.disabled || pending) {
        return;
      }
      pending = true;
      save.disabled = true;
      const r = await sendWithPromise<{done: boolean, error: number}>(
          'securityKeySetPIN', changing ? current.input.value : '', fresh.input.value);
      pending = false;
      if (r.error === 0) {
        end(changing ? 'The PIN is changed.' : 'The PIN is set.');
      } else if (r.error === ERR_PIN_INVALID && changing) {
        const retries = (st.retries ?? 1) - 1;
        if (retries <= 0) {
          end(keyError(ERR_PIN_BLOCKED));
        } else {
          prompt({...st, retries}, `Wrong PIN.${triesLeft(retries)}`);
        }
      } else {
        end(keyError(r.error));
      }
    };
    s.show([text(changing ? `Enter the key's PIN, then the new one.${triesLeft(st.retries)}` :
                            'This key has no PIN yet. Choose one: you\'ll type it when signing in with the key.'),
            ...(changing ? [current.wrap] : []), fresh.wrap, again.wrap],
           [button('Cancel', () => s.close(), 'sk-pin-cancel'), save]);
    check();
  };
  touchScreen(s, 'sk-pin-cancel');
  sendWithPromise<StartPin>('securityKeyStartSetPIN').then(st => {
    pending = false;
    if (!st.done) {
      if (st.retries === 0) {
        end(keyError(ERR_PIN_BLOCKED));
      } else {
        prompt(st);
      }
    } else {
      end(keyError(st.error ?? -1));
    }
  });
}

// --- reset ----------------------------------------------------------------------
function resetDialog() {
  const s = stepDialog('sk-reset-dialog', 'Reset security key', () => send('securityKeyResetClose'));
  const end = (message: string) => s.show([text(message)], [button('Done', () => s.close(), 'sk-reset-done')]);
  const go = button('Reset', () => {
    touchScreen(s, 'sk-reset-cancel');
    sendWithPromise<number>('securityKeyReset').then(first => {
      if (first !== 0) {
        end(first === ERR_INVALID_COMMAND ? 'This security key can\'t be reset from here.' : keyError(first));
        return;
      }
      s.show([el('div', 'sk-touch'), text('Touch the key again to confirm.')],
             [button('Cancel', () => s.close(), 'sk-reset-cancel')]);
      sendWithPromise<number>('securityKeyCompleteReset').then(code => {
        end(code === 0 ? 'The security key is reset.' :
            code === ERR_NOT_ALLOWED ? 'The key only resets within a few seconds of being plugged in. Take it out, put it back, and try again.' :
            keyError(code));
      });
    });
  }, 'sk-reset-go');
  go.classList.add('primary');
  s.show([text('Resetting removes everything on the key: its PIN, its fingerprints and every sign-in stored on it. Sites it signed you in to won\'t know it any more.')],
         [button('Cancel', () => s.close(), 'sk-reset-cancel'), go]);
}

// --- shared: a PIN for credential management and fingerprints ----------------------
// Both flows ask the key's PIN after the touch; a wrong one answers
// [minPinLength, retries].
function askPin(s: Steps, prefix: string, intro: string, min: number,
                send_: (pin: string) => Promise<null|[number, number]>, onReady: () => void, retries?: number) {
  const pin = pinField(`${prefix}-pin`, 'PIN');
  const go = button('Continue', () => void submit(), `${prefix}-pin-go`);
  go.classList.add('primary');
  if (retries !== undefined) {
    pin.hint.textContent = `Wrong PIN.${triesLeft(retries)}`;
    pin.wrap.classList.add('invalid');
  }
  const check = () => {
    go.disabled = !!pinProblem(pin.input.value, min);
  };
  pin.input.addEventListener('input', check);
  pin.input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !go.disabled) {
      void submit();
    }
  });
  const submit = async () => {
    go.disabled = true;
    const r = await send_(pin.input.value);
    if (r === null) {
      onReady();
    } else {
      askPin(s, prefix, intro, r[0], send_, onReady, r[1]);
    }
  };
  s.show([text(intro), pin.wrap], [button('Cancel', () => s.close(), `${prefix}-cancel`), go]);
  check();
}

// --- sign-in data on the key -------------------------------------------------------
interface KeyCredential {
  credentialId: string;
  relyingPartyId: string;
  userHandle: string;
  userName: string;
  userDisplayName: string;
}

function credentialsDialog() {
  const s = stepDialog('sk-creds-dialog', 'Sign-in data on the key', () => {
    onCredentialsFinished = null;
    send('securityKeyCredentialManagementClose');
  });
  const end = (message: string) => s.show([text(message)], [button('Done', () => s.close(), 'sk-creds-done')]);
  onCredentialsFinished = end;
  let canRename = false;
  const list = async () => {
    const creds = await sendWithPromise<KeyCredential[]>('securityKeyCredentialManagementEnumerate');
    const box = card();
    box.id = 'sk-creds-list';
    box.append(...creds.map(c => {
      const controls = el('div', 'controls');
      if (canRename) {
        controls.append(iconButton('edit', `Rename ${c.userName}`, () => rename(c), 'sk-cred-edit'));
      }
      controls.append(iconButton('x', `Remove ${c.userName} on ${c.relyingPartyId}`, async () => {
        if (await confirmDialog({id: 'sk-cred-remove-dialog', title: 'Remove this sign-in from the key?',
                                 body: `${c.userName || c.userDisplayName} on ${c.relyingPartyId}. You won't be able to sign in to it with this key.`,
                                 confirm: 'Remove'})) {
          const r = await sendWithPromise<{success: boolean, message: string}>(
              'securityKeyCredentialManagementDelete', [c.credentialId]);
          if (r.success) {
            void list();
          } else {
            end(r.message);
          }
        }
      }, 'sk-cred-remove'));
      const r = row({label: c.relyingPartyId, sub: c.userDisplayName || c.userName, control: controls});
      r.classList.add('sk-cred');
      return r;
    }));
    if (!creds.length) {
      box.append(note('Nothing stored on this key.'));
    }
    s.show([box], [button('Done', () => s.close(), 'sk-creds-done')]);
  };
  const rename = (c: KeyCredential) => {
    const name = el('input', 'field');
    name.id = 'sk-cred-name';
    name.value = c.userName;
    const shown = el('input', 'field');
    shown.id = 'sk-cred-display';
    shown.value = c.userDisplayName;
    const f1 = el('label', 'se-field');
    f1.append(el('span', 'se-label', 'User name'), name);
    const f2 = el('label', 'se-field');
    f2.append(el('span', 'se-label', 'Display name'), shown);
    const save = button('Save', async () => {
      save.disabled = true;
      const r = await sendWithPromise<{success: boolean, message: string}>(
          'securityKeyCredentialManagementUpdate', c.credentialId, c.userHandle, name.value.trim(), shown.value.trim());
      if (r.success) {
        void list();
      } else {
        end(r.message);
      }
    }, 'sk-cred-save');
    save.classList.add('primary');
    s.show([text(c.relyingPartyId), f1, f2], [button('Cancel', () => void list(), 'sk-cred-cancel'), save]);
  };
  touchScreen(s, 'sk-creds-cancel');
  sendWithPromise<{minPinLength: number, supportsUpdateUserInformation: boolean}>(
      'securityKeyCredentialManagementStart').then(st => {
    canRename = st.supportsUpdateUserInformation;
    askPin(s, 'sk-creds', 'Enter the key\'s PIN to see what\'s stored on it.', st.minPinLength,
           pin => sendWithPromise<null|[number, number]>('securityKeyCredentialManagementPIN', pin),
           () => void list());
  });
}

// --- fingerprints --------------------------------------------------------------------
interface Enrollment {
  id: string;
  name: string;
}

function fingerprintsDialog() {
  let enrolling = false;
  let maxName = 32;
  const s = stepDialog('sk-bio-dialog', 'Fingerprints on the key', () => {
    onBioError = onBioStatus = null;
    if (enrolling) {
      send('securityKeyBioEnrollCancel');
    }
    send('securityKeyBioEnrollClose');
  });
  const end = (message: string) => s.show([text(message)], [button('Done', () => s.close(), 'sk-bio-done')]);
  onBioError = message => {
    enrolling = false;
    end(message);
  };
  let ring: HTMLElement|null = null;
  let total = 0;
  onBioStatus = st => {
    if (!ring) {
      return;
    }
    total = Math.max(total, st.remaining + 1);
    const done = total ? Math.round(100 * (total - st.remaining) / total) : 0;
    ring.style.setProperty('--sk-progress', `${done}%`);
    ring.dataset['remaining'] = String(st.remaining);
  };
  const showList = (enrollments: Enrollment[]) => {
    const box = card();
    box.id = 'sk-bio-list';
    box.append(...enrollments.map(e => {
      const controls = el('div', 'controls');
      controls.append(
          iconButton('edit', `Rename ${e.name}`, () => nameIt(e), 'sk-bio-edit'),
          iconButton('x', `Remove ${e.name}`, async () => {
            if (await confirmDialog({id: 'sk-bio-remove-dialog', title: 'Remove this fingerprint?',
                                     body: e.name, confirm: 'Remove'})) {
              showList(await sendWithPromise<Enrollment[]>('securityKeyBioEnrollDelete', e.id));
            }
          }, 'sk-bio-remove'));
      const r = row({label: e.name, control: controls});
      r.classList.add('sk-bio');
      return r;
    }));
    if (!enrollments.length) {
      box.append(note('No fingerprints on this key yet.'));
    }
    const add = button('Add a fingerprint', () => void enroll(), 'sk-bio-add');
    add.classList.add('primary');
    s.show([box], [button('Done', () => s.close(), 'sk-bio-done'), add]);
  };
  const enroll = async () => {
    ring = el('div', 'sk-ring');
    ring.id = 'sk-bio-ring';
    total = 0;
    enrolling = true;
    s.show([ring, text('Touch the key\'s sensor with your finger, lift it, and touch again until the ring is full.')],
           [button('Cancel', () => s.close(), 'sk-bio-cancel')]);
    const r = await sendWithPromise<{code: number, remaining: number, enrollment?: Enrollment}>(
        'securityKeyBioEnrollStartEnrolling');
    enrolling = false;
    ring = null;
    if (r.code === 0 && r.enrollment) {
      nameIt(r.enrollment);
    } else if (r.code === ERR_KEEPALIVE_CANCEL) {
      showList(await sendWithPromise<Enrollment[]>('securityKeyBioEnrollEnumerate'));
    } else {
      end(r.code === ERR_FP_DATABASE_FULL ? 'The key has no room for another fingerprint. Remove one first.' :
          keyError(r.code));
    }
  };
  const nameIt = (e: Enrollment) => {
    const name = el('input', 'field');
    name.id = 'sk-bio-name';
    name.value = e.name;
    name.maxLength = maxName;
    const f = el('label', 'se-field');
    f.append(el('span', 'se-label', 'Name'), name);
    const save = button('Save', async () => {
      save.disabled = true;
      showList(await sendWithPromise<Enrollment[]>('securityKeyBioEnrollRename', e.id, name.value.trim() || e.name));
    }, 'sk-bio-save');
    save.classList.add('primary');
    s.show([text('A name for this fingerprint, such as the finger it is.'), f],
           [button('Cancel', async () => showList(await sendWithPromise<Enrollment[]>('securityKeyBioEnrollEnumerate')),
                   'sk-bio-name-cancel'), save]);
  };
  touchScreen(s, 'sk-bio-cancel');
  sendWithPromise<[number, number]>('securityKeyBioEnrollStart').then(([min]) => {
    askPin(s, 'sk-bio', 'Enter the key\'s PIN to manage its fingerprints.', min,
           pin => sendWithPromise<null|[number, number]>('securityKeyBioEnrollProvidePIN', pin),
           async () => {
             const info = await sendWithPromise<{maxTemplateFriendlyName: number}>('securityKeyBioEnrollGetSensorInfo');
             maxName = info.maxTemplateFriendlyName || maxName;
             showList(await sendWithPromise<Enrollment[]>('securityKeyBioEnrollEnumerate'));
           });
  });
}

export function securityKeysBlock(): HTMLElement[] {
  const rows = [
    row({label: 'PIN', sub: 'Set or change the PIN you type when signing in with your key.',
         keywords: 'security key pin fido webauthn passkey', onClick: () => pinDialog(), id: 'sk-pin'}),
    row({label: 'Sign-in data', sub: 'The sites your key signs you in to, stored on the key.',
         keywords: 'security key passkeys credentials sign-in data', onClick: () => credentialsDialog(), id: 'sk-creds'}),
    row({label: 'Fingerprints', sub: 'For keys with a fingerprint sensor.',
         keywords: 'security key fingerprint biometric', onClick: () => fingerprintsDialog(), id: 'sk-bio'}),
    row({label: 'Reset', sub: 'Remove everything on your key, its PIN included.',
         keywords: 'security key reset erase', onClick: () => resetDialog(), id: 'sk-reset'}),
  ];
  const c = card(...rows);
  c.id = 'security-keys';
  return [heading('Security keys'), c];
}
