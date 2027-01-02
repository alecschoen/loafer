// Profiles (LOAF-301): a profile keeps its own logins, cookies and site data,
// and spaces are given one in their editor. Here, as the maintainer picked
// (V3): each profile a card -- its colour, initial, name and spaces -- and the
// chosen one's details in a panel beside them: its name, renamed as you type,
// its colour, its spaces, Clear its data and Delete, asked about in place.
// "+ New profile" is the last card. The default, every space's to start, can
// be renamed and recoloured but not deleted.
// Also: whether moving a playing tab to another profile asks first; and
// whether favourites are shared or each profile's own (LOAF-380), each
// card then saying how many it has.
import {callbackRouter, handler} from '../browser_proxy.js';
import {setBool, watchPrefs} from '../loafer_prefs.js';
import type {SpaceProfile} from '../loafer_settings.mojom-webui.js';
import {button, card, el, heading, note, radios, row, segmented, toggleRow} from '../rows.js';

// The colours a profile can have; the browser gives each new one the next
// (spaces_service.cc's kProfileColors).
const COLORS = ['#e8935a', '#4ea6dc', '#4fbf86', '#e2789e', '#9b84e0', '#d9a93b'];

function avatar(name: string, color: string, cls = ''): HTMLElement {
  const a = el('span', `profile-av ${cls}`.trim(), (name[0] || '?').toUpperCase());
  if (color) {
    a.style.background = color;
  } else {
    a.classList.add('plain');
  }
  return a;
}

function favouritesCount(n: number): string {
  return `${n} ${n === 1 ? 'favourite' : 'favourites'}`;
}

// Turning separate favourites on asks first (the maintainer's mockup, 2026-10-30):
// each profile starts with a copy of today's list, picked to start, or
// empty. Resolves the pick, or null for Cancel, Esc or a click outside.
function askSeparateFavourites(defaultName: string): Promise<'copy'|'empty'|null> {
  return new Promise(resolve => {
    const shade = el('div', 'dialog-shade');
    shade.id = 'favourites-ask';
    const box = el('div', 'dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const title = 'Give each profile its own favourites?';
    box.setAttribute('aria-label', title);
    let pick: 'copy'|'empty' = 'copy';
    const choice = radios<'copy'|'empty'>('favourites-start', [
      {value: 'copy', label: 'Start each with today\'s favourites',
       sub: 'Nothing disappears; remove what doesn\'t belong.'},
      {value: 'empty', label: 'Start the others empty', sub: `${defaultName} keeps today's list.`},
    ], v => pick = v);
    choice.set(pick);
    const done = (answer: 'copy'|'empty'|null) => {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve(answer);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    };
    const ok = button('Give each its own', () => done(pick), 'favourites-ask-confirm');
    ok.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(button('Cancel', () => done(null), 'favourites-ask-cancel'), ok);
    box.append(el('h3', 'dialog-title', title), card(...choice.rows),
               el('p', 'dialog-body', 'Switching back to Shared puts them in one list again, without doubles.'),
               bar);
    shade.append(box);
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done(null);
      }
    });
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    ok.focus();
  });
}

function spacesLine(p: SpaceProfile): string {
  const on = p.spaces.length ? p.spaces.join(', ') : 'No spaces yet';
  return p.id === 0 ? `${on} · every new space starts here` : on;
}

export function buildProfiles(): HTMLElement {
  const page = el('div');
  const grid = el('div', 'profile-grid');
  grid.id = 'profiles-list';
  const detail = el('div', 'profile-detail');
  detail.id = 'profile-detail';
  const layout = el('div', 'profile-layout');
  layout.append(grid, detail);

  const {row: askRow, toggle: ask} = toggleRow(
      {id: 'pref-askBeforeMovingLive', label: 'Ask before moving a playing tab to another profile',
       sub: 'Moving a tab to a space on another profile reopens it there, signed in as that profile. Undo always puts it back.',
       keywords: 'profile move playing ask call video reopen'},
      on => setBool('askBeforeMovingLive', on));

  const {row: shownRow, toggle: shown} = toggleRow(
      {id: 'pref-showSpaceProfile', label: 'Show the profile beside a space\'s name',
       sub: 'Its first letter in its colour, for a space on another profile than the default.',
       keywords: 'profile space name circle letter hide show sidebar'},
      on => setBool('showSpaceProfile', on));

  let profiles: SpaceProfile[] = [];
  let separate = false;

  // Favourites shared, or each profile's own (LOAF-380). On asks first;
  // off merges the lists back without asking, nothing being lost.
  const favourites = segmented<boolean>('favourites-mode', [[false, 'Shared'], [true, 'Each its own']], async on => {
    if (!on) {
      handler.setSeparateFavorites(false, false);
      return;
    }
    favourites.set(false);  // until it's answered
    const start = await askSeparateFavourites(profiles[0]?.name || 'The default profile');
    if (start) {
      favourites.set(true);
      handler.setSeparateFavorites(true, start === 'copy');
    }
  });
  const favouritesRow = row({label: 'Favourites', sub: 'Every profile shows the same favourites, or each keeps its own.',
                             control: favourites.el, id: 'favourites-mode-row',
                             keywords: 'favourites favorites profile shared separate own each', noBarFlip: true});

  page.append(
      note('A profile keeps its own logins, cookies and site data, so spaces on different profiles can be signed in to different accounts. History and saved passwords are shared. Pick a space\'s profile in its editor.'),
      card(favouritesRow), layout, heading('In the sidebar'), card(shownRow),
      heading('Moving tabs'), card(askRow));

  let picked = 0;
  let naming = false;
  let asking: 'clear'|'delete'|null = null;

  // With favourites of its own, a deleted profile's go too (LOAF-380).
  const ownFavourites = (p: SpaceProfile) =>
      separate && p.favorites > 0 ? `, and its ${favouritesCount(p.favorites)},` : '';

  // A question in the panel, in place of a dialog.
  const question = (p: SpaceProfile): HTMLElement|null => {
    if (!asking) {
      return null;
    }
    const kind = asking;
    const box = el('div', 'profile-ask');
    const text = el('p');
    text.append(
        el('b', '', kind === 'delete' ? `Delete ${p.name}?` : `Clear ${p.name}'s data?`),
        document.createTextNode(kind === 'delete'
            ? (p.spaces.length
                   ? ` ${p.spaces.join(' and ')} ${p.spaces.length === 1 ? 'goes' : 'go'} back to the default profile, and its logins, cookies and site data${ownFavourites(p)} are deleted from this computer.`
                   : ` Its logins, cookies and site data${ownFavourites(p)} are deleted from this computer.`)
            : ' Its logins, cookies and site data are deleted, so its spaces are signed out of everything. Its tabs stay open.'));
    const cancel = button('Cancel', () => {
      asking = null;
      renderDetail();
    }, 'profile-ask-cancel');
    const go = button(kind === 'delete' ? `Delete ${p.name}` : 'Clear', () => {
      if (kind === 'delete') {
        handler.deleteSpaceProfile(p.id);
        picked = 0;
      } else {
        handler.clearSpaceProfileData(p.id);
      }
      asking = null;
      renderDetail();
    }, kind === 'delete' ? 'profile-delete-confirm' : 'profile-clear-confirm');
    go.classList.add(kind === 'delete' ? 'danger-solid' : 'dark');
    box.append(text, cancel, go);
    return box;
  };

  const renderDetail = () => {
    if (naming) {
      const name = el('input', 'profile-name');
      name.id = 'profile-new-name';
      name.placeholder = 'Name it, like Work';
      name.setAttribute('aria-label', 'New profile name');
      // Its colour picked as it's named (2026-10-27): the next one
      // along to start, as the browser would give it.
      const others = profiles.filter(x => x.id !== 0).length;
      const next = COLORS[others % COLORS.length]!;
      let color = next;
      const av = avatar('?', color, 'big');
      name.addEventListener('input', () => {
        av.textContent = (name.value.trim()[0] || '?').toUpperCase();
      });
      const make = async () => {
        if (!name.value.trim()) {
          name.focus();
          return;
        }
        const {profileId} = await handler.createSpaceProfile(name.value.trim());
        if (profileId && color !== next) {
          handler.setSpaceProfileColor(profileId, color);
        }
        naming = false;
        picked = profileId || picked;
      };
      name.addEventListener('keydown', async e => {
        if (e.key === 'Enter') {
          await make();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          naming = false;
          render();
        }
      });
      const top = el('div', 'profile-top');
      top.append(av, name);
      const swatches = el('div', 'profile-swatches');
      swatches.id = 'profile-new-colors';
      const drawSwatches = () => swatches.replaceChildren(...COLORS.map(c => {
        const s = el('button', 'profile-swatch' + (c === color ? ' on' : ''));
        s.type = 'button';
        s.style.background = c;
        s.setAttribute('aria-label', `Colour ${c}`);
        s.addEventListener('click', () => {
          color = c;
          av.style.background = c;
          drawSwatches();
          name.focus();
        });
        return s;
      }));
      drawSwatches();
      const acts = el('div', 'profile-acts');
      const cancel = button('Cancel', () => {
        naming = false;
        render();
      }, 'profile-new-cancel');
      const create = button('Make profile', () => void make(), 'profile-new-make');
      create.classList.add('dark');
      acts.append(cancel, create);
      detail.replaceChildren(top, el('div', 'profile-k', 'Colour'), swatches, acts);
      setTimeout(() => name.focus(), 0);
      return;
    }
    const p = profiles.find(x => x.id === picked) || profiles[0];
    if (!p) {
      detail.replaceChildren();
      return;
    }
    const name = el('input', 'profile-name');
    name.id = `profile-${p.id}-name`;
    name.value = p.name;
    name.setAttribute('aria-label', 'Name');
    // Renamed as you type: saved a moment after the last key, or on leaving.
    let typing = 0;
    const save = () => {
      clearTimeout(typing);
      const v = name.value.trim();
      if (v && v !== p.name) {
        handler.renameSpaceProfile(p.id, v);
      }
    };
    name.addEventListener('input', () => {
      clearTimeout(typing);
      typing = setTimeout(save, 500);
      grid.querySelector(`[data-id="${p.id}"] .profile-card-name`)?.replaceChildren(name.value);
    });
    name.addEventListener('blur', save);
    name.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        name.blur();
      }
    });
    const top = el('div', 'profile-top');
    top.append(avatar(p.name, p.color, 'big'), name);

    const swatches = el('div', 'profile-swatches');
    for (const c of COLORS) {
      const s = el('button', 'profile-swatch');
      s.type = 'button';
      s.style.background = c;
      s.setAttribute('aria-label', `Colour ${c}`);
      s.classList.toggle('on', c.toLowerCase() === p.color.toLowerCase());
      s.addEventListener('click', () => handler.setSpaceProfileColor(p.id, c));
      swatches.append(s);
    }
    const acts = el('div', 'profile-acts');
    acts.append(button('Clear its data', () => {
      asking = 'clear';
      renderDetail();
    }, `profile-${p.id}-clear`));
    if (p.id !== 0) {
      const del = button('Delete', () => {
        asking = 'delete';
        renderDetail();
      }, `profile-${p.id}-delete`);
      del.classList.add('danger');
      acts.append(del);
    }
    const parts: HTMLElement[] = [top, el('div', 'profile-k', 'Colour'), swatches,
                                  el('div', 'profile-k', 'Spaces'), el('div', 'row-sub', spacesLine(p)), acts];
    const q = question(p);
    if (q) {
      parts.push(q);
    }
    detail.replaceChildren(...parts);
  };

  const render = () => {
    if (!profiles.some(p => p.id === picked)) {
      picked = 0;
    }
    const cards: HTMLElement[] = profiles.map(p => {
      const c = el('button', 'profile-card' + (p.id === picked && !naming ? ' on' : ''));
      c.type = 'button';
      c.dataset['id'] = String(p.id);
      c.id = `profile-${p.id}`;
      c.dataset['search'] = `${p.name} profile ${p.spaces.join(' ')}`.toLowerCase();
      c.append(avatar(p.name, p.color), el('span', 'profile-card-name', p.name),
               el('span', 'profile-card-spaces', p.spaces.length ? p.spaces.join(', ') : 'No spaces yet'));
      if (separate) {
        c.append(el('span', 'profile-card-spaces profile-card-favs', favouritesCount(p.favorites)));
      }
      c.addEventListener('click', () => {
        picked = p.id;
        naming = false;
        asking = null;
        render();
      });
      return c;
    });
    const add = el('button', 'profile-card add' + (naming ? ' on' : ''), '+ New profile');
    add.type = 'button';
    add.id = 'profile-new';
    add.dataset['search'] = 'new profile add create work';
    add.addEventListener('click', () => {
      naming = true;
      asking = null;
      render();
    });
    grid.replaceChildren(...cards, add);
    renderDetail();
  };

  const load = async () => {
    ({profiles, separateFavorites: separate} = await handler.getSpaceProfiles());
    favourites.set(separate);
    render();
  };
  callbackRouter.onSpaceProfilesChanged.addListener(() => {
    // While a name is being typed, only the list's data: redrawing the
    // panel would take the field from under the keys.
    const typingName = document.activeElement?.classList.contains('profile-name') && !naming;
    void handler.getSpaceProfiles().then(r => {
      profiles = r.profiles;
      separate = r.separateFavorites;
      if (!document.getElementById('favourites-ask')) {
        favourites.set(separate);
      }
      if (!typingName) {
        render();
      }
    });
  });
  watchPrefs(prefs => {
    ask.set(prefs.askBeforeMovingLive);
    shown.set(prefs.showSpaceProfile);
  });
  void load();
  return page;
}
