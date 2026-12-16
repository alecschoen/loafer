// What's new (LOAF-279): the release notes, as pages in the quick start's
// card -- one page for each new feature, its icon drawn large, then "And
// also": what got better, what was fixed, and what changed in Chromium. The
// notes come from the browser (ui/loafer/whats_new/whats_new.cc): this run's
// update when the sidebar's card opened it, this minor version's from
// ⋯ > What's new and Settings > About.
import type {PageHandlerRemote, WhatsNewNote} from './loafer_commandbar.mojom-webui.js';
import {SPACE_ICONS} from './space_icons.js';

interface Page {
  // A new feature, or the closing page with the rest.
  note?: WhatsNewNote;
  rest?: WhatsNewNote[];
}

let handler: PageHandlerRemote;
let card: HTMLElement;
let version = '';
let chromium = '';
let features = 0;
let pages: Page[] = [];
let at = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''):
    HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) {
    e.className = cls;
  }
  if (text) {
    e.textContent = text;
  }
  return e;
}

function iconSvg(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'wn-icon');
  const shapes = SPACE_ICONS.find(([n]) => n === name)?.[1] ||
                 SPACE_ICONS.find(([n]) => n === 'sparkles')?.[1] || [];
  for (const [tag, attrs] of shapes) {
    const shape = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) {
      shape.setAttribute(k, v);
    }
    svg.appendChild(shape);
  }
  return svg;
}

const GROUPS: Array<[string, string]> = [['new', 'New'], ['better', 'Better'], ['fixed', 'Fixed']];

function render() {
  const page = pages[at]!;
  card.textContent = '';
  card.dataset['whatsNew'] = page.note ? 'feature' : 'also';
  if (page.note) {
    const hero = el('div', 'qs-pic wn-hero');
    hero.appendChild(iconSvg(page.note.icon));
    card.appendChild(hero);
  }
  const body = el('div', 'qs-body');
  body.appendChild(el('div', 'wn-kicker', `What's new in Loafer ${version}`));
  if (page.note) {
    body.appendChild(el('h1', 'qs-title', page.note.title));
    body.appendChild(el('p', 'qs-line', page.note.text));
  } else {
    body.appendChild(el('h1', 'qs-title', features ? 'And also' : 'What\'s new'));
    const list = el('div', 'wn-list');
    if (chromium) {
      const line = el('div', 'wn-chromium');
      line.id = 'wn-chromium';
      line.append(iconSvg('shield'), el('span', '', chromium));
      list.appendChild(line);
    }
    for (const [kind, label] of GROUPS) {
      const items = (page.rest || []).filter(n => n.kind === kind);
      if (!items.length) {
        continue;
      }
      list.appendChild(el('div', 'wn-group', label));
      for (const n of items) {
        const item = el('div', 'wn-item');
        item.dataset['kind'] = n.kind;
        item.append(el('div', 'wn-item-title', n.title), el('div', 'wn-item-text', n.text));
        list.appendChild(item);
      }
    }
    if (!list.children.length) {
      list.appendChild(el('p', 'qs-line', 'Nothing new to tell this time.'));
    }
    body.appendChild(list);
  }
  card.appendChild(body);

  const foot = el('div', 'qs-foot');
  const dots = el('div', 'qs-progress');
  pages.forEach((_, i) => {
    const d = el('button', i === at ? 'qs-step on' : 'qs-step');
    d.setAttribute('aria-label', `Page ${i + 1}`);
    d.addEventListener('click', () => go(i));
    dots.appendChild(d);
  });
  const close = el('button', 'qs-skip', 'Close');
  close.id = 'wn-close';
  close.addEventListener('click', finish);
  foot.append(dots, close);
  if (at > 0) {
    const back = el('button', 'qs-btn', 'Back');
    back.id = 'wn-back';
    back.addEventListener('click', () => go(at - 1));
    foot.appendChild(back);
  }
  const last = at === pages.length - 1;
  const next = el('button', 'qs-btn main', last ? 'Got it' : 'Next');
  next.id = 'wn-next';
  next.addEventListener('click', () => last ? finish() : go(at + 1));
  foot.appendChild(next);
  card.appendChild(foot);
  next.focus();
}

function go(i: number) {
  at = Math.max(0, Math.min(pages.length - 1, i));
  render();
}

function finish() {
  document.removeEventListener('keydown', onKey, true);
  handler.whatsNewDone();
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    finish();
  } else if (e.key === 'ArrowRight' && at < pages.length - 1) {
    go(at + 1);
  } else if (e.key === 'ArrowLeft' && at > 0) {
    go(at - 1);
  }
}

// Shows What's new at its first page.
export async function startWhatsNew(h: PageHandlerRemote) {
  handler = h;
  card = document.getElementById('guide')!;
  card.setAttribute('aria-label', 'What\'s new');
  const update = await handler.whatsNew();
  version = update.version;
  chromium = update.chromiumLine;
  const fresh = update.notes.filter(n => n.kind === 'new');
  const rest = update.notes.filter(n => n.kind !== 'new');
  features = fresh.length;
  pages = fresh.map(note => ({note}));
  if (rest.length || chromium || !pages.length) {
    pages.push({rest});
  }
  at = 0;
  document.removeEventListener('keydown', onKey, true);
  document.addEventListener('keydown', onKey, true);
  render();
}
