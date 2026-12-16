// Downloads (LOAF-192): where files go, and whether to ask each time --
// Chromium's prefs through settingsPrivate, and Chromium's handler
// (DownloadsHandler) for the folder picker. The folder shows as its path, as
// on Chromium's Linux page (its getDownloadLocationText is ChromeOS's only:
// called here, Chromium stops on an unhandled message). Kinds of file set to
// open by themselves can be cleared (LOAF-269).
import {addWebUiListener, send} from '../chromium_handlers.js';
import {button, card, el, row, toggleRow} from '../rows.js';
import {isLocked, setPref, watchPref} from '../settings_prefs.js';

export function buildDownloads(): HTMLElement {
  const page = el('div');
  const folder = el('div', 'row-sub');
  folder.id = 'download-folder';
  const change = button('Change', () => send('selectDownloadLocation'), 'download-change');
  const where = row({label: 'Save files to', keywords: 'download folder location directory path',
                     control: change, id: 'download-location'});
  where.querySelector('.row-text')!.appendChild(folder);
  const {row: ask, toggle} = toggleRow(
      {id: 'download-ask', label: 'Ask where to save each file',
       sub: 'Choose a folder for every download, instead of the one above.',
       keywords: 'download prompt save as location'},
      on => setPref('download.prompt_for_download', on));
  // Files of a kind set to open by themselves after downloading (LOAF-269):
  // shown while there are any, as on Chromium's page (DownloadsHandler).
  const clear = button('Clear', () => send('resetAutoOpenFileTypes'), 'download-auto-open-clear');
  const autoOpen = row({label: 'Some files open automatically after downloading',
                        sub: 'Kinds of file you chose to always open. Clear to be asked again.',
                        keywords: 'download open automatically auto open file types reset',
                        control: clear, id: 'download-auto-open'});
  autoOpen.hidden = true;
  addWebUiListener('auto-open-downloads-changed', (on: boolean) => {
    autoOpen.hidden = !on;
  });
  page.append(card(where, ask, autoOpen));
  send('initializeDownloads');

  watchPref('download.default_directory', pref => {
    folder.textContent = String(pref.value);
    change.disabled = isLocked(pref);
  });
  watchPref('download.prompt_for_download', pref => {
    toggle.set(Boolean(pref.value));
    toggle.el.disabled = isLocked(pref);
  });
  return page;
}
