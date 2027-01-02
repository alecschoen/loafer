// Your data (LOAF-157): Loafer to another device, as one file the user moves
// themselves -- no cloud. Export writes spaces, pins and favourites, the
// settings and shortcuts, search engines, the site settings the user set,
// the extension list and, if chosen, history; never login cookies or saved
// passwords. Locked with a password (the default), the file can't be read,
// or changed unnoticed, without it: scrypt and AES-256-GCM, in the browser
// (loafer_profile_transfer.cc). Import reads a file, asks its password if
// it's locked, shows what's in it, and merges it -- or replaces this
// profile's spaces with it. What it would loosen of this profile's privacy
// has a switch each, off (LOAF-685).
import {handler} from '../browser_proxy.js';
import type {ImportPreview} from '../loafer_settings.mojom-webui.js';
import {button, card, confirmDialog, el, heading, note, radios, row, toggleRow} from '../rows.js';
import {openImportDialog} from './import_browser.js';
import {buildSync} from './sync.js';

const MIN_PASSWORD = 12;
// "Suggest one": 20 characters from 32 -- no l, o, 0 or 1 to misread -- in
// groups of four: 100 bits, more than any password is worth guessing.
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function suggestPassword(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const chars = [...bytes].map(b => ALPHABET[b % ALPHABET.length]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

// A rough strength: the characters' kinds and the length. Enough to steer
// away from short or plain passwords; the minimum is enforced either way.
function strength(pw: string): {text: string, ok: boolean} {
  if (!pw) {
    return {text: `At least ${MIN_PASSWORD} characters.`, ok: false};
  }
  if (pw.length < MIN_PASSWORD) {
    return {text: `Too short: at least ${MIN_PASSWORD} characters.`, ok: false};
  }
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  const bits = Math.round(pw.length * Math.log2(Math.max(pool, 2)));
  return {text: bits >= 80 ? 'Strong.' : bits >= 60 ? 'Good.' : 'Weak: longer is safer.', ok: true};
}

function field(id: string, placeholder: string): HTMLInputElement {
  const i = el('input', 'field');
  i.id = id;
  i.type = 'password';
  i.placeholder = placeholder;
  i.autocomplete = 'new-password';
  i.spellcheck = false;
  return i;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function buildData(): HTMLElement {
  const page = el('div');
  // Sync between your devices (LOAF-428), first.
  page.append(buildSync());

  // --- export -----------------------------------------------------------------
  let locked = true;
  let history = false;
  const pw = field('data-pw', 'Password');
  const pw2 = field('data-pw2', 'The same again');
  const suggest = button('Suggest one', () => {
    const s = suggestPassword();
    pw.value = pw2.value = s;
    // Shown, to be written down or kept: it can't be recovered.
    pw.type = pw2.type = 'text';
    drawExport();
  }, 'data-suggest');
  const strengthLine = el('div', 'row-sub');
  strengthLine.id = 'data-strength';
  const pwRow = row({label: 'Password', keywords: 'password encrypt lock protect',
                     sub: 'Needed to import it. It can\'t be recovered: keep it somewhere safe.',
                     control: suggest, id: 'data-password'});
  const inputs = el('div', 'data-inputs');
  inputs.append(pw, pw2);
  pwRow.querySelector('.row-text')!.append(inputs, strengthLine);

  const {row: lockRow, toggle: lockToggle} = toggleRow(
      {id: 'data-lock', noBarFlip: true, label: 'Protect with a password',
       sub: 'Encrypted, so the file can\'t be read or changed without it.',
       keywords: 'password encrypt lock protect'},
      on => {
        locked = on;
        if (!on) {
          history = false;
          historyToggle.set(false);
        }
        drawExport();
      });
  lockToggle.set(true);
  const {row: historyRow, toggle: historyToggle} = toggleRow(
      {id: 'data-history', noBarFlip: true, label: 'Include history',
       sub: 'The pages you visited. Only in a file protected with a password.',
       keywords: 'history visited pages'},
      on => {
        history = on && locked;
        historyToggle.set(history);
        drawExport();
      });
  const exportResult = note('');
  exportResult.id = 'data-export-result';
  exportResult.hidden = true;
  const exportButton = button('Export…', async () => {
    exportButton.disabled = true;
    exportResult.hidden = false;
    exportResult.textContent = locked ? 'Encrypting… this takes a few seconds.' : 'Exporting…';
    const {status, path} = await handler.exportProfile(history, locked ? pw.value : '');
    exportButton.disabled = false;
    exportResult.textContent =
        status === 'saved' ? `Saved to ${path}.` :
        status === 'cancelled' ? '' : 'Couldn\'t export: the file couldn\'t be written.';
    exportResult.hidden = status === 'cancelled';
    if (status === 'saved') {
      pw.value = pw2.value = '';
      pw.type = pw2.type = 'password';
      drawExport();
    }
  }, 'data-export');
  const exportRow = row({label: 'Export your Loafer',
                         sub: 'Spaces, pins and favourites, settings and shortcuts, search engines, themes, ' +
                              'site settings and your extensions\' names. Never passwords or logins.',
                         keywords: 'export backup move another device laptop transfer',
                         control: exportButton, id: 'data-export-row'});

  const drawExport = () => {
    pwRow.hidden = !locked;
    historyToggle.el.disabled = !locked;
    const s = strength(pw.value);
    const same = pw.value === pw2.value;
    strengthLine.textContent = s.ok && !same && pw2.value ? 'The two don\'t match.' : s.text;
    exportButton.disabled = locked && !(s.ok && same);
  };
  pw.addEventListener('input', drawExport);
  pw2.addEventListener('input', drawExport);
  page.append(heading('Export'), card(lockRow, pwRow, historyRow, exportRow), exportResult);
  drawExport();

  // --- import -----------------------------------------------------------------
  const importResult = note('');
  importResult.id = 'data-import-result';
  importResult.hidden = true;
  const say = (text: string) => {
    importResult.textContent = text;
    importResult.hidden = !text;
  };

  const unlockPw = field('data-unlock-pw', 'Its password');
  unlockPw.autocomplete = 'current-password';
  const unlockButton = button('Unlock', async () => {
    unlockButton.disabled = true;
    say('Decrypting… this takes a few seconds.');
    const preview = await handler.unlockImport(unlockPw.value);
    unlockButton.disabled = false;
    show(preview.preview);
  }, 'data-unlock-go');
  const unlockRow = row({label: 'This file is protected with a password', control: unlockButton,
                         id: 'data-unlock'});
  unlockRow.querySelector('.row-text')!.append(unlockPw);
  unlockPw.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      unlockButton.click();
    }
  });
  const unlockCard = card(unlockRow);
  unlockCard.hidden = true;

  let replace = false;
  const list = el('div', 'row-sub');
  list.id = 'data-preview-list';
  const what = row({label: 'In this file', id: 'data-preview-what'});
  what.querySelector('.row-text')!.append(list);
  const mode = radios<'merge'|'replace'>('data-mode', [
    {value: 'merge', label: 'Merge',
     sub: 'Adds what\'s new: spaces by name, pins by address. Keeps what\'s here.'},
    {value: 'replace', label: 'Replace',
     sub: 'This profile\'s spaces, pins and favourites become the file\'s.'},
  ], v => replace = v === 'replace');
  mode.set('merge');
  const applyButton = button('Import', async () => {
    applyButton.disabled = true;
    const {message} = await handler.applyImport(replace, [...wanted]);
    previewCard.hidden = true;
    say(message);
  }, 'data-apply');
  const applyRow = row({label: 'Import it', sub: ' ', control: applyButton, id: 'data-apply-row'});
  const privacyRow = row({label: 'This file also changes your privacy',
                          sub: 'These stay as you have them, unless you switch one on.',
                          id: 'data-privacy'});
  // The changes switched on, by id.
  const wanted = new Set<string>();
  let privacyRows: HTMLElement[] = [];
  const drawPrivacy = (changes: ImportPreview['privacy']) => {
    wanted.clear();
    privacyRows.forEach(r => r.remove());
    privacyRows = changes.map(c => toggleRow(
        {id: `data-privacy-${c.id}`, noBarFlip: true, label: c.label, sub: c.sub},
        on => {
          if (on) {
            wanted.add(c.id);
          } else {
            wanted.delete(c.id);
          }
        }).row);
    applyRow.before(...privacyRows);
    privacyRow.hidden = !changes.length;
    applyRow.querySelector('.row-sub')!.textContent =
        changes.length ? 'Your other settings take the file\'s.' : 'Your settings take the file\'s.';
  };
  const previewCard = card(what, ...mode.rows, privacyRow, applyRow);
  previewCard.hidden = true;

  const show = (p: ImportPreview) => {
    unlockCard.hidden = p.status !== 'needs_password' && p.status !== 'wrong_password';
    previewCard.hidden = p.status !== 'ok';
    switch (p.status) {
      case 'ok': {
        const parts = [plural(p.spaces, 'space', 'spaces'), plural(p.pins, 'pin', 'pins'),
                       plural(p.favorites, 'favourite', 'favourites'),
                       plural(p.engines, 'search engine', 'search engines'),
                       plural(p.themes, 'theme', 'themes'),
                       plural(p.sites, 'site setting', 'site settings'),
                       plural(p.extensions, 'extension', 'extensions')];
        if (p.history) {
          parts.push(plural(p.history, 'history entry', 'history entries'));
        }
        if (p.settings) {
          parts.push('settings and shortcuts');
        }
        const when = p.created ? new Date(p.created).toLocaleDateString() : '';
        list.textContent = `${parts.join(', ')}. From Loafer ${p.madeBy || '?'}` +
                           (when ? `, ${when}.` : '.');
        applyButton.disabled = false;
        drawPrivacy(p.privacy);
        mode.set('merge');
        replace = false;
        say('');
        break;
      }
      case 'needs_password':
        unlockPw.value = '';
        say('');
        unlockPw.focus();
        break;
      case 'wrong_password':
        say('That password doesn\'t open it, or the file was changed since it was made.');
        unlockPw.select();
        break;
      case 'too_new':
        say('This file was made by a newer Loafer: update this one to import it.');
        break;
      case 'not_an_export':
        say('That isn\'t a Loafer export.');
        break;
      case 'unreadable':
        say('That file couldn\'t be read.');
        break;
      default:
        say('');
    }
  };
  const importButton = button('Import…', async () => {
    const {preview} = await handler.chooseImport();
    show(preview);
  }, 'data-import');
  const importRow = row({label: 'Import from another device',
                         sub: 'A file exported from Loafer. You see what\'s in it first.',
                         keywords: 'import restore move another device laptop transfer',
                         control: importButton, id: 'data-import-row'});
  page.append(heading('Import'), card(importRow), unlockCard, previewCard, importResult);
  // From another browser (LOAF-272 part D): Chromium's importer.
  const browserRow = row({label: 'Import from another browser',
                          sub: 'Bookmarks, history, passwords and more from Firefox and others, or a bookmarks file.',
                          keywords: 'import firefox chromium bookmarks history passwords another browser html',
                          control: button('Import…', () => void openImportDialog(), 'data-import-browser'),
                          id: 'data-import-browser-row'});
  page.append(card(browserRow));

  // --- reset (LOAF-269) ---------------------------------------------------------
  // Loafer's own settings and Chromium's to their defaults; what's yours
  // stays. The browser's list of what it resets and keeps:
  // LoaferSettingsPageHandler::ResetSettings.
  const resetDone = note('');
  resetDone.id = 'data-reset-done';
  resetDone.hidden = true;
  const resetButton = button('Reset…', async () => {
    if (!await confirmDialog({
          id: 'reset-dialog', title: 'Reset settings?',
          body: 'Loafer\'s settings and the browser\'s go back to how they were at first: look and feel, privacy, search engines, site permissions, startup, performance, shortcuts and accessibility. Your spaces, pins, tabs, extensions, history, cookies and saved passwords stay.',
          confirm: 'Reset'})) {
      return;
    }
    resetButton.disabled = true;
    const {done} = await handler.resetSettings();
    resetButton.disabled = false;
    resetDone.textContent = done ? 'Settings are back to their defaults.' : 'The reset didn\'t run. Try again.';
    resetDone.hidden = false;
  }, 'data-reset');
  const resetRow = row({label: 'Reset settings',
                        sub: 'Every setting back to how it was at first. Your spaces, pins, tabs and extensions stay.',
                        keywords: 'reset restore defaults factory settings clean start over',
                        control: resetButton, id: 'data-reset-row'});
  page.append(heading('Reset'), card(resetRow), resetDone);
  return page;
}
