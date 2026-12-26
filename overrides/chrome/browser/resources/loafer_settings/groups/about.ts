// About: the version, as Chromium's About page shows it (LOAF-170), and on
// Windows how Loafer updates itself (LOAF-498); and where to report a problem
// or suggest an idea (LOAF-518).
import {callbackRouter, handler} from '../browser_proxy.js';
import type {UpdateStatus} from '../loafer_settings.mojom-webui.js';
import {button, card, el, note, radios, row} from '../rows.js';

// "just now", "5 minutes ago", "2 hours ago", "yesterday", "3 days ago".
function ago(ms: number): string {
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return minutes === 1 ? 'a minute ago' : `${minutes} minutes ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
  }
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function mb(bytes: number): number {
  return Math.round(bytes / (1024 * 1024));
}

function updatesBlock(versionText: string): HTMLElement[] {
  let state: UpdateStatus = {available: false, tells: false, mode: 2, state: 'idle', version: '',
                             received: 0, total: 0, lastCheck: 0, reason: ''};
  const modes = radios<number>('updates', [
    {value: 2, label: 'Automatic updates',
     sub: 'Checks twice a day and downloads a new version in the background. GitHub sees your IP address, nothing else.'},
    {value: 1, label: 'Update when I ask',
     sub: 'GitHub is only contacted when you check for updates.'},
    {value: 0, label: 'Off',
     sub: 'Loafer never checks. New versions are yours to download from GitHub.'},
  ], mode => {
    if (mode !== state.mode) {
      state = {...state, mode};
      handler.setUpdateMode(mode);
      draw();
    }
  });
  for (const r of modes.rows) {
    r.dataset['search'] += ' updates update new version github automatic';
  }
  // Where Loafer only tells (Linux's package, LOAF-602).
  const TOLD: Array<[string, string]> = [
    ['Tell me about new versions', 'Checks twice a day. GitHub sees your IP address, nothing else.'],
    ['Check when I ask', 'GitHub is only contacted when you check for a new version.'],
    ['Off', 'Loafer never checks.'],
  ];
  const action = button('Check for updates', () => {
    if (state.state === 'ready') {
      handler.restartToUpdate();
      return;
    }
    if (state.state === 'out') {
      handler.openPage('release');
      return;
    }
    state = {...state, state: 'checking'};
    draw();
    handler.checkForUpdates();
  }, 'update-action');
  const statusRow = row({label: 'Up to date', sub: '', control: action, id: 'update-status',
                         keywords: 'check for updates restart new version'});
  const label = statusRow.querySelector<HTMLElement>('.row-label')!;
  const text = statusRow.querySelector<HTMLElement>('.row-text')!;
  const sub = el('div', 'row-sub');
  // A tab in the main window, as the licences are.
  const link = el('button', 'row-link', 'Loafer\'s releases on GitHub');
  link.id = 'update-releases';
  link.addEventListener('click', e => {
    e.stopPropagation();
    handler.openPage('releases');
  });
  const bar = el('div', 'update-bar');
  const fill = el('div', 'update-bar-fill');
  bar.appendChild(fill);
  text.append(sub, bar);
  const c = card(...modes.rows, statusRow);
  c.id = 'about-updates';
  const intro = note('New versions of Loafer come from its releases on GitHub:');

  const checked = () => state.lastCheck ? `Checked ${ago(state.lastCheck)}` : 'Not checked yet';
  const draw = () => {
    // Windows updates itself. On Linux only a package from GitHub looks for a
    // newer one; any other is updated by what installed it.
    c.hidden = intro.hidden = !state.available;
    if (state.tells) {
      intro.textContent = 'On Linux, Loafer tells you about a new version. You download and install it yourself:';
      modes.rows.forEach((r, i) => {
        r.querySelector('.row-label')!.textContent = TOLD[i]![0];
        r.querySelector('.row-sub')!.textContent = TOLD[i]![1];
      });
    }
    modes.set(state.mode);
    let title = 'Up to date';
    let detail = checked();
    let act = 'Check for updates';
    let busy = false;
    bar.hidden = true;
    sub.replaceChildren();
    switch (state.state) {
      case 'checking':
        title = 'Checking for updates…';
        detail = '';
        act = 'Checking…';
        busy = true;
        break;
      case 'downloading':
      case 'installing':
        title = `Downloading Loafer ${state.version}`;
        detail = state.state === 'installing' ? 'Installing…' :
            `${mb(state.received)} of ${mb(state.total)} MB`;
        bar.hidden = false;
        fill.style.width = `${state.total ? Math.min(100, 100 * state.received / state.total) : 0}%`;
        act = '';
        break;
      case 'ready':
        title = `Loafer ${state.version} is ready`;
        detail = 'Restart to finish. Your windows and tabs stay open.';
        act = 'Restart';
        break;
      case 'out':
        title = `Loafer ${state.version} is out`;
        detail = `You have ${versionText.split(' ')[0]} · ${checked()}`;
        act = 'Open the download page';
        break;
      case 'unreachable':
        title = 'Couldn\'t reach GitHub';
        detail = `${checked()} · tries again in a few hours`;
        break;
      case 'refused':
        title = 'The update didn\'t pass Loafer\'s check';
        detail = state.reason === 'download' ?
            'The download didn\'t match its signature, so it was deleted. Tries again later.' :
            'Its signature didn\'t match, so nothing was downloaded. Tries again later.';
        break;
      case 'failed':
        title = 'The update couldn\'t be installed';
        detail = 'Tries again later.';
        break;
    }
    if (state.mode === 0 && state.state !== 'ready') {
      title = 'Updates are off';
      sub.append(`Loafer ${versionText} · `, link);
      detail = '';
      act = '';
    }
    label.textContent = title;
    if (detail) {
      sub.textContent = detail;
    }
    sub.hidden = !sub.textContent;
    // Automatic checks by itself; the button is there to ask now.
    action.hidden = !act;
    action.textContent = act;
    action.disabled = busy;
    statusRow.classList.toggle('busy', busy);
  };
  callbackRouter.onUpdateStatusChanged.addListener((s: UpdateStatus) => {
    state = s;
    draw();
  });
  handler.getUpdateStatus().then(({status}) => {
    state = status;
    draw();
  });
  draw();
  return [intro, c];
}

export async function buildAbout(): Promise<HTMLElement> {
  const page = el('div');
  const {version} = await handler.getVersion();
  const v = el('span', 'value', version);
  v.id = 'about-version';
  page.appendChild(card(
      row({label: 'Version', control: v, keywords: 'chromium update build'}),
      row({label: 'What\'s new', keywords: 'release notes changes update new features',
           sub: 'What changed in this version, in plain words.',
           onClick: () => handler.openWhatsNew(), id: 'about-whats-new'}),
      row({label: 'Open-source licences', keywords: 'credits licenses legal',
           sub: 'The open-source software Loafer is made of, and its licences.',
           onClick: () => handler.openCredits(), id: 'about-credits'})));
  // "Loafer 1.0.1 (abc1234) · Chromium …": the version alone, for "Updates
  // are off".
  const short = version.replace(/^Loafer /, '').split(' ')[0] ?? '';
  page.append(...updatesBlock(short));
  const report = card(
      row({label: 'Report a problem', keywords: 'bug issue feedback github',
           sub: 'Opens a form on GitHub with Loafer\'s version and your system filled in. You check it and send it yourself.',
           onClick: () => handler.openPage('problem'), id: 'about-report-problem'}),
      row({label: 'Suggest an idea', keywords: 'feature request feedback github',
           sub: 'Opens the form for ideas on GitHub.',
           onClick: () => handler.openPage('idea'), id: 'about-suggest-idea'}));
  report.id = 'about-report';
  page.append(note('Reports and ideas are public, on Loafer\'s GitHub page. Sending one needs a GitHub account.'),
              report);
  return page;
}
