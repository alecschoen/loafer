// Autofill (LOAF-272 parts C and E): the addresses Loafer fills into forms
// -- listed, added, edited with the fields each country uses, removed --
// through chrome.autofillPrivate, as Chromium's autofill page reaches them;
// whether it saves and fills them at all; and the way to the passwords,
// Chromium's Password Manager, which stays a page of its own. Its own group
// (Alec, 2026-10-16), with the payment methods (LOAF-286, payments.ts).
import {handler} from '../browser_proxy.js';
import {button, card, confirmDialog, el, heading, iconButton, note, row, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';
import {paymentsBlock} from './payments.js';

type Address = chrome.autofillPrivate.AddressEntry;
const ap = chrome.autofillPrivate;

function valueOf(a: Address|null, type: chrome.autofillPrivate.FieldType): string {
  return a?.fields.find(f => f.type === type)?.value || '';
}

// One address, added or edited: its country first, then the fields that
// country's addresses have, in its order (getAddressComponents), and a
// phone and an email.
async function addressDialog(existing: Address|null): Promise<void> {
  const FT = ap.FieldType;
  const countries = await ap.getCountryList(false);
  return new Promise(resolve => {
    const shade = el('div', 'dialog-shade');
    shade.id = 'address-dialog';
    const box = el('div', 'dialog dialog-wide');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = existing ? 'Edit address' : 'Add an address';
    box.setAttribute('aria-label', title);

    const country = el('select', 'select');
    country.id = 'address-country';
    country.setAttribute('aria-label', 'Country or region');
    for (const c of countries) {
      if (!c.countryCode) {
        continue;  // the list's separator
      }
      const o = el('option', '', c.name || c.countryCode);
      o.value = c.countryCode;
      country.append(o);
    }
    country.value = valueOf(existing, FT.ADDRESS_HOME_COUNTRY) ||
                    navigator.language.split('-')[1]?.toUpperCase() || 'US';
    const countryRow = el('label', 'se-field');
    countryRow.append(el('span', 'se-label', 'Country or region'), country);

    const fields = el('div', 'address-fields');
    const inputs = new Map<chrome.autofillPrivate.FieldType, HTMLInputElement>();
    let languageCode = existing?.languageCode || '';
    const input = (type: chrome.autofillPrivate.FieldType, label: string, long: boolean, placeholder = '') => {
      const wrap = el('label', `se-field${long ? ' long' : ''}`);
      const i = el('input', 'field');
      i.id = `address-${String(type).toLowerCase()}`;
      i.value = inputs.get(type)?.value ?? valueOf(existing, type);
      i.placeholder = placeholder;
      i.addEventListener('input', () => update());
      wrap.append(el('span', 'se-label', label), i);
      inputs.set(type, i);
      return wrap;
    };
    const drawFields = async () => {
      const layout = await ap.getAddressComponents(country.value);
      languageCode = layout.languageCode;
      const rows = layout.components.map(r => {
        const line = el('div', 'address-row');
        for (const c of r.row) {
          line.append(input(c.field, c.fieldName, c.isLongField, c.placeholder || ''));
        }
        return line;
      });
      const contact = el('div', 'address-row');
      contact.append(input(FT.PHONE_HOME_WHOLE_NUMBER, 'Phone', false),
                     input(FT.EMAIL_ADDRESS, 'Email', false));
      fields.replaceChildren(...rows, contact);
      update();
    };
    country.addEventListener('change', () => void drawFields());

    const cancel = button('Cancel', () => done(), 'address-cancel');
    const save = button('Save', () => commit(), 'address-save');
    save.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(cancel, save);
    box.append(el('h3', 'dialog-title', title), countryRow, fields, bar);
    shade.append(box);

    // Something to save: any field but the country.
    const update = () => {
      save.disabled = ![...inputs.values()].some(i => i.isConnected && i.value.trim());
    };
    const done = () => {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve();
    };
    const commit = () => {
      if (save.disabled) {
        return;
      }
      const out: chrome.autofillPrivate.AddressField[] = [{type: FT.ADDRESS_HOME_COUNTRY, value: country.value}];
      for (const [type, i] of inputs) {
        if (i.isConnected) {
          out.push({type, value: i.value.trim()});
        }
      }
      ap.saveAddress({guid: existing?.guid, fields: out, languageCode});
      done();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done();
      }
    };
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done();
      }
    });
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    void drawFields().then(() => fields.querySelector('input')?.focus());
  });
}

export function buildAutofill(): HTMLElement {
  const page = el('div');

  // --- addresses ---------------------------------------------------------------
  const {row: onRow, toggle: on} = toggleRow(
      {id: 'autofill-addresses-on', label: 'Save and fill addresses',
       sub: 'Loafer offers your addresses in forms, and saves new ones you type.',
       keywords: 'autofill address addresses forms fill save'},
      value => setPref('autofill.profile_enabled', value));
  // Switched off, Chromium saves no address (AddressDataManager drops it):
  // Add and Edit wait for it to be on.
  let enabled = false;
  let shown: Address[]|null = null;  // null until the list first comes
  const list = card();
  list.id = 'autofill-addresses';
  const add = button('Add an address', () => void addressDialog(null), 'autofill-add-address');
  watchPref('autofill.profile_enabled', p => {
    enabled = Boolean(p.value);
    on.set(enabled);
    on.el.disabled = isLocked(p);
    add.disabled = !enabled;
    if (shown) {
      draw(shown);
    }
  });
  page.append(heading('Addresses'), card(onRow), list,
              card(row({label: 'A new address', control: add, keywords: 'add address autofill'})));

  function draw(addresses: Address[]) {
    shown = addresses;
    list.replaceChildren(...addresses.map(a => {
      const controls = el('div', 'controls');
      controls.append(
          Object.assign(iconButton('edit', `Edit ${a.metadata?.summaryLabel || 'address'}`, () => void addressDialog(a), 'address-edit'),
                        {disabled: !enabled}),
          iconButton('x', `Remove ${a.metadata?.summaryLabel || 'address'}`, async () => {
            if (a.guid && await confirmDialog({id: 'address-remove-dialog', title: 'Remove this address?',
                                                body: a.metadata?.summaryLabel || '', confirm: 'Remove'})) {
              ap.removeAddress(a.guid);
            }
          }, 'address-remove'));
      // Chromium's sublabel starts with ", ", for its page to put straight
      // after the label; here it's a line of its own (LOAF-293).
      const sub = (a.metadata?.summarySublabel || '').replace(/^[\s,]+/, '');
      const r = row({label: a.metadata?.summaryLabel || 'Address', sub,
                     control: controls, keywords: 'address autofill'});
      r.classList.add('address');
      r.dataset['guid'] = a.guid || '';
      return r;
    }));
    if (!addresses.length) {
      // Off is ungoogled's default (its inox prefs patch).
      const empty = note(enabled ? 'None yet. Loafer offers to save one when you fill in a form.' :
                                   'Off: Loafer doesn\'t save or fill addresses. Switch it on to add one.');
      empty.id = 'autofill-addresses-none';
      list.append(empty);
    }
  }
  ap.getAddressList().then(draw);
  ap.onPersonalDataChanged.addListener((addresses: Address[]) => draw(addresses));

  // --- payment methods (LOAF-286) -------------------------------------------------
  page.append(...paymentsBlock());

  // --- passwords ---------------------------------------------------------------------
  page.append(heading('Passwords'),
              card(row({label: 'Passwords', sub: 'See, change, export or delete the passwords Loafer saved. In the Password Manager, in the main window.',
                        keywords: 'passwords password manager saved logins delete export',
                        onClick: () => handler.openPage('passwords'), id: 'autofill-passwords'})));
  return page;
}
