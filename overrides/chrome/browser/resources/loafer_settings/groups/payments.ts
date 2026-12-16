// Payment methods (LOAF-286), in the Autofill group under the addresses:
// the cards and IBANs Loafer fills into forms, through
// chrome.autofillPrivate as Chromium's payments page reaches them. Local
// ones only -- server cards, virtual cards, benefits and pay-over-time come
// from a Google account's sync, which ungoogled has none of. No re-auth:
// Chromium has none on Linux (the mandatory re-auth pref isn't registered
// there), so getLocalCard hands the full number over as its page gets it.
//
// Saving cards is off by default (ungoogled's inox prefs patch); while off
// Chromium saves none, so Add and Edit wait for the switch, as addresses do.
import {button, card, confirmDialog, el, heading, iconButton, note, row, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

type Card = chrome.autofillPrivate.CreditCardEntry;
type Iban = chrome.autofillPrivate.IbanEntry;
const ap = chrome.autofillPrivate;

const CARDS_PREF = 'autofill.credit_card_enabled';
const CVC_PREF = 'autofill.payment_cvc_storage';

// A card number as Chromium's edit dialog checks it: spaces and dashes out,
// 12-19 digits, and the Luhn checksum.
export function validCardNumber(raw: string): boolean {
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d{12,19}$/.test(digits)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) {
        d -= 9;
      }
    }
    sum += d;
  }
  return sum % 10 === 0;
}

// A dialog shell in the window's look: its id, title, the fields, and Save.
function dialogShell(id: string, title: string): {
  shade: HTMLElement, box: HTMLElement, save: HTMLButtonElement, done: () => void,
  bar: HTMLElement, onCommit: (f: () => void) => void,
} {
  const shade = el('div', 'dialog-shade');
  shade.id = id;
  const box = el('div', 'dialog dialog-wide');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  box.append(el('h3', 'dialog-title', title));
  let commit = () => {};
  const cancel = button('Cancel', () => done(), `${id}-cancel`);
  const save = button('Save', () => commit(), `${id}-save`);
  save.classList.add('primary');
  const bar = el('div', 'dialog-buttons');
  bar.append(cancel, save);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      done();
    }
  };
  const done = () => {
    document.removeEventListener('keydown', onKey, true);
    shade.remove();
  };
  shade.addEventListener('click', e => {
    if (e.target === shade) {
      done();
    }
  });
  shade.append(box);
  document.addEventListener('keydown', onKey, true);
  return {shade, box, save, done, bar, onCommit: f => {
    commit = f;
  }};
}

function field(id: string, label: string, value: string, hint = ''): {wrap: HTMLElement, input: HTMLInputElement, hint: HTMLElement} {
  const wrap = el('label', 'se-field');
  const input = el('input', 'field');
  input.id = id;
  input.value = value;
  const h = el('span', 'se-hint', hint);
  wrap.append(el('span', 'se-label', label), input, h);
  return {wrap, input, hint: h};
}

function select(id: string, label: string, options: string[], value: string): {wrap: HTMLElement, sel: HTMLSelectElement} {
  const wrap = el('label', 'se-field');
  const sel = el('select', 'select');
  sel.id = id;
  for (const o of options) {
    const opt = el('option', '', o);
    opt.value = o;
    sel.append(opt);
  }
  sel.value = value;
  wrap.append(el('span', 'se-label', label), sel);
  return {wrap, sel};
}

// Add a card, or edit one: its full number and code come from getLocalCard.
async function cardDialog(existing: Card|null, withCvc: boolean) {
  const full = existing?.guid ? await ap.getLocalCard(existing.guid) : null;
  const now = new Date();
  const thisYear = now.getFullYear();
  const months = Array.from({length: 12}, (_, i) => String(i + 1).padStart(2, '0'));
  const years = Array.from({length: 20}, (_, i) => String(thisYear + i));
  // A card saved with an earlier year keeps it on the list.
  if (full?.expirationYear && !years.includes(full.expirationYear)) {
    years.unshift(full.expirationYear);
  }
  const d = dialogShell('card-dialog', existing ? 'Edit card' : 'Add a card');
  const NUMBER_HINT = '';
  const number = field('card-number', 'Card number', full?.cardNumber || '', NUMBER_HINT);
  number.input.inputMode = 'numeric';
  number.input.autocomplete = 'off';
  const month = select('card-month', 'Month', months,
                       (full?.expirationMonth || String(now.getMonth() + 1)).padStart(2, '0'));
  const year = select('card-year', 'Year', years, full?.expirationYear || String(thisYear));
  const expiry = el('div', 'address-row');
  expiry.append(month.wrap, year.wrap);
  const expiryHint = el('p', 'se-hint card-expiry-hint');
  const name = field('card-name', 'Name on card', full?.name || '');
  const nickname = field('card-nickname', 'Nickname (optional)', full?.nickname || '');
  nickname.input.maxLength = 25;
  const cvc = field('card-cvc', 'Security code (optional)', full?.cvc || '');
  cvc.input.inputMode = 'numeric';
  cvc.input.maxLength = 4;
  d.box.append(number.wrap, expiry, expiryHint, name.wrap, nickname.wrap);
  if (withCvc) {
    d.box.append(cvc.wrap);
  }
  d.box.append(d.bar);

  let touched = false;
  const update = () => {
    const digits = number.input.value.replace(/[\s-]/g, '');
    const numberOk = validCardNumber(number.input.value);
    // As Chromium's dialog: said from 16 digits, or once left.
    const sayNumber = !numberOk && (digits.length >= 16 || touched) && digits.length > 0;
    number.wrap.classList.toggle('invalid', sayNumber);
    number.hint.textContent = sayNumber ? 'Not a card number.' : NUMBER_HINT;
    const y = Number(year.sel.value);
    const m = Number(month.sel.value);
    const expired = y < thisYear || (y === thisYear && m < now.getMonth() + 1);
    expiryHint.textContent = expired ? 'This card has expired.' : '';
    expiryHint.hidden = !expired;
    const nicknameOk = !/\d/.test(nickname.input.value);
    nickname.wrap.classList.toggle('invalid', !nicknameOk);
    nickname.hint.textContent = nicknameOk ? '' : 'A nickname can\'t have numbers in it.';
    d.save.disabled = !numberOk || expired || !nicknameOk;
  };
  number.input.addEventListener('input', update);
  number.input.addEventListener('blur', () => {
    touched = true;
    update();
  });
  month.sel.addEventListener('change', update);
  year.sel.addEventListener('change', update);
  nickname.input.addEventListener('input', update);
  d.onCommit(() => {
    if (d.save.disabled) {
      return;
    }
    ap.saveCreditCard({
      guid: existing?.guid,
      cardNumber: number.input.value.replace(/[\s-]/g, ''),
      expirationMonth: String(Number(month.sel.value)),
      expirationYear: year.sel.value,
      name: name.input.value.trim(),
      nickname: nickname.input.value.trim(),
      cvc: withCvc ? cvc.input.value.trim() : full?.cvc,
    });
    d.done();
  });
  (document.getElementById('win') || document.body).append(d.shade);
  update();
  number.input.focus();
}

// Add an IBAN, or edit one: checked by Chromium (isValidIban) as typed.
function ibanDialog(existing: Iban|null) {
  const d = dialogShell('iban-dialog', existing ? 'Edit IBAN' : 'Add an IBAN');
  const value = field('iban-value', 'IBAN', existing?.value || '');
  value.input.autocomplete = 'off';
  const nickname = field('iban-nickname', 'Nickname (optional)', existing?.nickname || '');
  nickname.input.maxLength = 25;
  d.box.append(value.wrap, nickname.wrap, d.bar);
  let asked = 0;
  const update = async () => {
    const v = value.input.value.trim();
    const n = ++asked;
    const ok = !!v && await ap.isValidIban(v);
    if (n !== asked) {
      return;  // an older answer
    }
    const say = !ok && v.replace(/\s/g, '').length >= 15;
    value.wrap.classList.toggle('invalid', say);
    value.hint.textContent = say ? 'Not a valid IBAN.' : '';
    d.save.disabled = !ok;
  };
  value.input.addEventListener('input', () => void update());
  d.onCommit(() => {
    if (d.save.disabled) {
      return;
    }
    ap.saveIban({guid: existing?.guid, value: value.input.value.trim(),
                 nickname: nickname.input.value.trim()});
    d.done();
  });
  (document.getElementById('win') || document.body).append(d.shade);
  d.save.disabled = true;
  void update();
  value.input.focus();
}

export function paymentsBlock(): HTMLElement[] {
  let enabled = false;
  let withCvc = true;
  let cards: Card[]|null = null;
  let ibans: Iban[]|null = null;

  const {row: onRow, toggle: on} = toggleRow(
      {id: 'autofill-cards-on', label: 'Save and fill payment methods',
       sub: 'Loafer offers your cards and IBANs in forms, and saves new ones you type.',
       keywords: 'autofill payment cards credit debit iban save fill'},
      value => setPref(CARDS_PREF, value));
  const {row: cvcRow, toggle: cvc} = toggleRow(
      {id: 'autofill-cvc-on', label: 'Remember security codes',
       sub: 'The three or four digits on a card, filled in with it.',
       keywords: 'cvc cvv security code card'},
      value => setPref(CVC_PREF, value));

  const cardList = card();
  cardList.id = 'autofill-cards';
  const addCard = button('Add a card', () => void cardDialog(null, withCvc), 'autofill-add-card');
  const ibanList = card();
  ibanList.id = 'autofill-ibans';
  const addIban = button('Add an IBAN', () => ibanDialog(null), 'autofill-add-iban');

  const offNote = 'Off: Loafer doesn\'t save or fill payment methods. Switch it on to add one.';
  const drawCards = () => {
    if (!cards) {
      return;
    }
    cardList.replaceChildren(...cards.map(c => {
      const label = c.metadata?.summaryLabel || 'Card';
      const controls = el('div', 'controls');
      const edit = iconButton('edit', `Edit ${label}`, () => void cardDialog(c, withCvc), 'card-edit');
      edit.disabled = !enabled || !c.metadata?.isLocal;
      controls.append(edit, iconButton('x', `Remove ${label}`, async () => {
        if (c.guid && await confirmDialog({id: 'card-remove-dialog', title: 'Remove this card?',
                                            body: label, confirm: 'Remove'})) {
          ap.removePaymentsEntity(c.guid);
        }
      }, 'card-remove'));
      // Chromium's label is the nickname when there is one: not twice.
      const sub = [c.metadata?.summarySublabel, c.nickname !== label ? c.nickname : '']
          .filter(Boolean).join(' · ');
      const r = row({label, sub, control: controls, keywords: 'card payment'});
      r.classList.add('payment-card');
      r.dataset['guid'] = c.guid || '';
      return r;
    }));
    if (!cards.length) {
      const empty = note(enabled ? 'No cards yet. Loafer offers to save one when you pay on a site.' : offNote);
      empty.id = 'autofill-cards-none';
      cardList.append(empty);
    }
  };
  const drawIbans = () => {
    if (!ibans) {
      return;
    }
    ibanList.replaceChildren(...ibans.map(i => {
      const label = i.metadata?.summaryLabel || 'IBAN';
      const controls = el('div', 'controls');
      const edit = iconButton('edit', `Edit ${label}`, () => ibanDialog(i), 'iban-edit');
      edit.disabled = !enabled;
      controls.append(edit, iconButton('x', `Remove ${label}`, async () => {
        if (i.guid && await confirmDialog({id: 'iban-remove-dialog', title: 'Remove this IBAN?',
                                            body: label, confirm: 'Remove'})) {
          ap.removePaymentsEntity(i.guid);
        }
      }, 'iban-remove'));
      const r = row({label, sub: i.nickname || '', control: controls, keywords: 'iban bank account'});
      r.classList.add('payment-iban');
      r.dataset['guid'] = i.guid || '';
      return r;
    }));
    if (!ibans.length) {
      const empty = note(enabled ? 'No IBANs yet.' : offNote);
      empty.id = 'autofill-ibans-none';
      ibanList.append(empty);
    }
  };

  watchPref(CARDS_PREF, p => {
    enabled = Boolean(p.value);
    on.set(enabled);
    on.el.disabled = isLocked(p);
    addCard.disabled = addIban.disabled = !enabled;
    cvcRow.hidden = !enabled;
    drawCards();
    drawIbans();
  });
  watchPref(CVC_PREF, p => {
    withCvc = Boolean(p.value);
    cvc.set(withCvc);
    cvc.el.disabled = isLocked(p);
  });
  ap.getCreditCardList().then(list => {
    cards = list;
    drawCards();
  });
  ap.getIbanList().then(list => {
    ibans = list;
    drawIbans();
  });
  ap.onPersonalDataChanged.addListener((_a: unknown, c: Card[], i: Iban[]) => {
    cards = c;
    ibans = i;
    drawCards();
    drawIbans();
  });

  return [
    heading('Payment methods'), card(onRow, cvcRow),
    cardList, card(row({label: 'A new card', control: addCard, keywords: 'add card payment'})),
    heading('IBANs'),
    ibanList, card(row({label: 'A new IBAN', control: addIban, keywords: 'add iban bank account'})),
  ];
}
