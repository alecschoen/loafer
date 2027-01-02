// The reader view (LOAF-600): a page's article alone, in the space's colours
// and Loafer's font. Run in Loafer's isolated world in the page itself, after
// Mozilla's Readability.js, by loafer::reader (chrome/browser/ui/loafer/
// shell/reader.cc), which fills in what it is drawn with.
//
// It is a layer over the page, not a page of its own, so the address, the
// padlock, back, reload and the title stay the page's, and the page is where
// it was underneath. And it is how a site's text stays the site's: it never
// goes into a page of Loafer's, and what is drawn here can do nothing the
// site couldn't already. Even so nothing of the article is taken as it is:
// every element is made anew from a list of plain ones, with a link's address
// and a picture's and nothing else -- no script, style, handler, frame or
// form.
//
// The layer is a modal <dialog> in a closed shadow root: above everything the
// page has, the page behind it out of reach of the keyboard and of Find.
//
// What the browser asks of it afterwards goes through __loaferReader:
// state(), update(config), faces(files), close(). What open() and update()
// return names the font files the article needs, for the browser to send.
(() => {
  const C = $CONFIG;
  const up = window.__loaferReader;
  if (up) return up.open(C);

  const HTML = 'http://www.w3.org/1999/xhtml';
  // What an article is made of here. Anything else is taken apart: what it
  // holds is kept, itself not; what is in DROP goes with all it holds.
  const KEEP = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol',
    'li', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'code', 'kbd', 'samp', 'var',
    'em', 'strong', 'b', 'i', 'u', 's', 'sub', 'sup', 'small', 'mark', 'q',
    'cite', 'abbr', 'time', 'del', 'ins', 'br', 'hr', 'table', 'caption',
    'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'figure', 'figcaption',
    'ruby', 'rt', 'rp', 'bdi', 'bdo', 'wbr', 'div', 'section']);
  const DROP = new Set(['script', 'style', 'template', 'noscript', 'iframe',
    'frame', 'object', 'embed', 'form', 'input', 'button', 'select',
    'textarea', 'link', 'meta', 'base', 'svg', 'math', 'video', 'audio',
    'canvas', 'dialog', 'title', 'head']);

  const el = (name, cls, text) => {
    const e = document.createElementNS(HTML, name);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const web = (value, base) => {
    try {
      const u = new URL(value, base);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
    } catch { return null; }
  };
  const number = (e, name) => {
    const n = Number(e.getAttribute(name));
    return Number.isInteger(n) && n > 0 && n < 10000 ? n : 0;
  };

  // An icon on a line of its own says nothing here: what it sat beside, a
  // site's own button or notice, is gone. Nor does one as a whole figure.
  function lone(icon) {
    const box = icon.closest('p, div, section, figure, li, td, th');
    if (box?.localName === 'figure' ||
        box && !box.classList.contains('text') && !box.textContent.trim() &&
        !box.querySelector('img:not(.inline)')) {
      // Its link with it, which would be left without anything to press.
      const link = icon.closest('a');
      (link && !link.textContent.trim() && link.childElementCount === 1 ? link : icon).remove();
    }
  }
  function small() {
    if (this.naturalHeight >= 48 || this.naturalWidth >= 160) return;
    this.className = 'inline';
    lone(this);
  }

  // `from`, an article Readability took out of a copy of the page, made anew.
  // `ids`: where a link within the page leads, when that is in the article.
  function plain(from, ids) {
    const inPage = [];
    const copy = (node, into, depth) => {
      if (depth > 200) return;
      for (const n of node.childNodes) {
        if (n.nodeType === Node.TEXT_NODE) { into.append(n.data); continue; }
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        const name = n.localName;
        if (DROP.has(name)) continue;
        let made = null;
        if (name === 'img') {
          const src = web(n.getAttribute('src'), document.baseURI);
          if (!src) continue;
          made = el('img');
          made.loading = 'lazy';
          made.alt = n.getAttribute('alt') || '';
          const w = number(n, 'width'), h = number(n, 'height');
          if (w && h) { made.width = w; made.height = h; }
          // An icon or a formula in the line stays in it.
          if (h && h < 48) made.className = 'inline';
          // One that doesn't say its size is known once it's here.
          else if (!h) made.addEventListener('load', small, {once: true});
          made.src = src.href;
          into.append(made);
          continue;
        }
        if (name === 'a') {
          const to = web(n.getAttribute('href'), document.baseURI);
          if (to && to.hash && to.href.split('#')[0] === location.href.split('#')[0]) {
            made = el('a');
            inPage.push([made, to.hash.slice(1)]);
          } else if (to) {
            made = el('a');
            made.href = to.href;
            made.rel = 'noopener';
          }
        } else if (KEEP.has(name)) {
          // The title is the page's one h1 here.
          made = el(name === 'h1' ? 'h2' : name);
          if (name === 'td' || name === 'th') {
            const c = number(n, 'colspan'), r = number(n, 'rowspan');
            if (c) made.colSpan = c;
            if (r) made.rowSpan = r;
          } else if (name === 'ol' && number(n, 'start')) {
            made.start = number(n, 'start');
          }
        }
        if (made) {
          for (const k of ['dir', 'lang']) {
            const v = n.getAttribute(k);
            if (v && v.length < 40) made.setAttribute(k, v);
          }
        }
        if (n.id) ids.set(n.id, made || into);
        copy(n, made || into, depth + 1);
        if (made) into.append(made);
      }
    };
    const out = el('div', 'text');
    copy(from, out, 0);
    // A link to what isn't here is no link.
    for (const [a, id] of inPage) {
      let to = null;
      try { to = ids.get(decodeURIComponent(id)); } catch {}
      if (to && to !== out) {
        a.tabIndex = 0;
        a.setAttribute('role', 'link');
        a.className = 'here';
        a.addEventListener('click', () => to.scrollIntoView({block: 'center'}));
        a.addEventListener('keydown', e => { if (e.key === 'Enter') a.click(); });
      } else {
        a.replaceWith(...a.childNodes);
      }
    }
    for (const i of out.querySelectorAll('img.inline')) lone(i);
    // What is left empty, inside out: the boxes of what was dropped.
    for (const e of [...out.querySelectorAll('p, div, section, figure, li, ul, ol, h2, h3, h4, h5, h6, a')].reverse()) {
      if (!e.firstElementChild && !e.textContent.trim()) e.remove();
    }
    // A table to one side to scroll by itself.
    for (const t of out.querySelectorAll('table')) {
      const box = el('div', 'wide');
      t.replaceWith(box);
      box.append(t);
    }
    return out;
  }

  // The page's one big heading, when it has just one that isn't the site's
  // name: Readability goes by the tab's title when the heading is short, and
  // that is often the site's or only half of it.
  function ownTitle() {
    const big = [...document.querySelectorAll('h1')].filter(
        h => h.textContent.trim() && h.checkVisibility());
    if (big.length !== 1) return '';
    const [h] = big;
    const words = h.textContent.trim().replace(/\s+/g, ' ');
    const home = [...h.querySelectorAll('a[href]'), h.closest('a[href]')]
        .some(a => a?.pathname === '/');
    return words.length > 200 || home ||
        h.closest('nav, body > header, [role="banner"]') ? '' : words;
  }

  // The article, or null.
  function read() {
    let a = null;
    try {
      a = new Readability(document.cloneNode(true), {serializer: e => e, charThreshold: 200}).parse();
    } catch (e) {
      return null;
    }
    if (!a || !a.content || (a.textContent || '').trim().length < 200) return null;
    const ids = new Map();
    const text = plain(a.content, ids);
    const title = (ownTitle() || a.title || document.title ||
        location.hostname).trim();
    // The page's own heading again, straight under it.
    const first = text.querySelector('h2, h3, p');
    if (first && /^h/.test(first.localName) &&
        first.textContent.trim().replace(/\s+/g, ' ').toLowerCase() ===
            title.toLowerCase()) {
      first.remove();
    }
    // About 230 words a minute; Chinese and Japanese, without spaces, 500 signs.
    const words = a.textContent.trim();
    const signs = (words.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
    const minutes = Math.max(1, Math.round(signs / 500 +
        words.replace(/[\u3040-\u30ff\u3400-\u9fff]/g, ' ').split(/\s+/).filter(Boolean).length / 230));
    const by = (a.byline || '').trim().replace(/\s+/g, ' ').replace(/^by\s+/i, '');
    return {text, title, minutes, by: by.length < 80 ? by : '',
            dir: a.dir === 'rtl' ? 'rtl' : '', lang: a.lang || document.documentElement.lang || ''};
  }

  const SIZES = [14, 15, 16, 17, 18, 19, 20, 22, 24, 27, 30];
  const WIDTHS = {narrow: '34em', normal: '42em', wide: '54em'};
  const CSS = `
    :host { all: initial; }
    dialog { all: initial; position: fixed; inset: 0; display: block; overflow: auto;
      overscroll-behavior: contain; box-sizing: border-box; outline: none;
      background: var(--page); color: var(--text); color-scheme: var(--scheme);
      font: 400 var(--size)/1.65 var(--font); text-align: start;
      -webkit-font-smoothing: antialiased; }
    dialog::backdrop { background: transparent; }
    @media (prefers-reduced-motion: no-preference) {
      dialog.moves { animation: come var(--ms) ease-out; }
      @keyframes come { from { opacity: 0; } }
    }
    article { max-width: var(--width); margin: 0 auto; padding: 72px 32px 120px; overflow-wrap: break-word; }
    .from { color: var(--dim); font-size: max(12px, .74em); margin: 0 0 10px; }
    h1 { font-size: 1.95em; line-height: 1.2; font-weight: 650; margin: 0 0 .8em; text-wrap: balance; }
    h2 { font-size: 1.4em; } h3 { font-size: 1.18em; } h4, h5, h6 { font-size: 1em; }
    h2, h3, h4, h5, h6 { line-height: 1.3; font-weight: 650; margin: 1.7em 0 .6em; }
    p, ul, ol, dl, blockquote, pre, .wide { margin: 0 0 1.15em; }
    li { margin: .3em 0; } li p { margin: 0 0 .5em; } ul, ol { padding-inline-start: 1.5em; }
    dt { font-weight: 600; } dd { margin: 0 0 .6em 1.3em; }
    a { color: inherit; text-decoration: underline; text-decoration-color: var(--mid);
      text-decoration-thickness: 1px; text-underline-offset: .18em; cursor: pointer; border-radius: 3px; }
    a:hover { text-decoration-color: currentColor; }
    sup a, :is(h2, h3, h4, h5, h6) a { text-decoration: none; }
    :is(sup, h2, h3, h4, h5, h6) a:hover { text-decoration: underline; }
    img { max-width: 100%; height: auto; border-radius: 10px; }
    img:not(.inline) { display: block; margin: 1.4em auto; }
    img.inline { border-radius: 0; vertical-align: middle; }
    figure { margin: 1.6em 0; } figure img:not(.inline) { margin: 0 auto; }
    figcaption, caption { color: var(--dim); font-size: .8em; line-height: 1.45; margin-top: .7em; }
    blockquote { border-inline-start: 3px solid var(--line); padding-inline-start: 1em; color: var(--dim); }
    pre, code, kbd, samp { font-family: ui-monospace, monospace; font-size: .86em; }
    pre { background: var(--pill); border-radius: 10px; padding: .9em 1.1em; overflow: auto; line-height: 1.5; tab-size: 4; }
    pre code { font-size: 1em; }
    :not(pre) > code, kbd { background: var(--pill); border-radius: 5px; padding: .1em .35em; }
    hr { border: 0; border-top: 1px solid var(--line); margin: 2.2em 0; }
    mark { background: var(--pill); color: inherit; }
    .wide { overflow-x: auto; } .wide .wide { overflow: visible; }
    table { border-collapse: collapse; font-size: .86em; line-height: 1.45; }
    th, td { border-bottom: 1px solid var(--line); padding: .45em .8em; text-align: start; vertical-align: top; }
    .tools { position: fixed; top: 14px; inset-inline-end: 14px; display: flex; gap: 6px; }
    button { all: unset; box-sizing: border-box; cursor: pointer; font: 600 13px/1 var(--font); color: var(--text);
      height: 30px; min-width: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; }
    .tools > button { background: var(--solid); }
    .tools > button:hover, .tools > button[aria-expanded="true"] { background: var(--solid-hover); }
    button:focus-visible, a:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
    svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .panel { position: fixed; top: 52px; inset-inline-end: 14px; width: 252px; box-sizing: border-box; background: var(--menu);
      border-radius: 14px; padding: 12px; box-shadow: 0 8px 28px rgb(0 0 0 / .22), 0 0 0 1px var(--line); font: 400 13px/1.3 var(--font); }
    .panel[hidden] { display: none; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .row[hidden] { display: none; }
    .row + .row { margin-top: 10px; }
    .seg { display: flex; background: var(--pill); border-radius: 8px; padding: 2px; }
    .seg button { height: 26px; font-weight: 400; padding: 0 9px; border-radius: 6px; }
    .seg button:hover { background: var(--pill); }
    .seg button[aria-checked="true"] { background: var(--chosen); box-shadow: 0 1px 2px rgb(0 0 0 / .18); font-weight: 550; }
    .seg button[aria-disabled="true"] { opacity: .4; cursor: default; }
    .seg output { min-width: 26px; text-align: center; align-self: center; font-variant-numeric: tabular-nums; }
    @media print { dialog { position: static; overflow: visible; background: none; color: black; }
      article { padding: 0; } .tools, .panel { display: none; } }`;

  const host = document.createElement('loafer-reader');
  const root = host.attachShadow({mode: 'closed'});
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  // Printed, the article alone; and only its own scrollbar.
  const alone = new CSSStyleSheet();
  alone.replaceSync('@media print { body { display: none !important; } } ' +
                    ':root { scrollbar-width: none !important; }');

  const dialog = el('dialog');
  dialog.tabIndex = -1;
  root.append(dialog);
  let config = C, article = null, shown = false;

  // The buttons, and "Aa"'s card.
  const icon = paths => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    for (const d of paths) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      s.append(p);
    }
    return s;
  };
  const tools = el('div', 'tools');
  const aa = el('button', '', 'Aa');
  aa.id = 'aa';
  aa.title = 'Text and colours';
  aa.setAttribute('aria-label', 'Text and colours');
  aa.setAttribute('aria-expanded', 'false');
  const x = el('button');
  x.id = 'x';
  x.append(icon(C.close));
  tools.append(aa, x);
  const panel = el('div', 'panel');
  panel.hidden = true;
  const row = (label, ...what) => {
    const r = el('div', 'row');
    r.dataset.of = label;
    const seg = el('div', 'seg');
    seg.append(...what);
    seg.setAttribute('aria-label', label);
    r.append(el('span', '', label), seg);
    panel.append(r);
    return seg;
  };
  const less = el('button', '', 'A−'), more = el('button', '', 'A+'), now = el('output');
  less.id = 'less'; more.id = 'more';
  less.setAttribute('aria-label', 'Smaller text');
  more.setAttribute('aria-label', 'Larger text');
  row('Text size', less, now, more).setAttribute('role', 'group');
  const step = by => {
    const i = SIZES.findIndex(s => s >= config.size);
    const to = SIZES[Math.min(SIZES.length - 1, Math.max(0, (i < 0 ? SIZES.length - 1 : i) + by))];
    change('size', to);
  };
  less.addEventListener('click', () => step(-1));
  more.addEventListener('click', () => step(1));
  const choice = (label, key, options) => {
    const buttons = options.map(([value, text]) => {
      const b = el('button', '', text);
      b.setAttribute('role', 'radio');
      b.dataset.value = value;
      b.addEventListener('click', () => change(key, value));
      b.addEventListener('keydown', e => {
        const by = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
        if (!by) return;
        e.preventDefault();
        const next = buttons[(buttons.indexOf(b) + by + buttons.length) % buttons.length];
        next.click();
        next.focus();
      });
      return b;
    });
    row(label, ...buttons).setAttribute('role', 'radiogroup');
    return buttons;
  };
  const widths = choice('Width', 'width', [['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']]);
  const colours = choice('Colours', 'colours', [['space', 'Space'], ['paper', 'Paper']]);
  const fold = open => {
    panel.hidden = !open;
    aa.setAttribute('aria-expanded', String(open));
  };
  aa.addEventListener('click', () => fold(panel.hidden));
  x.addEventListener('click', () => close());
  dialog.addEventListener('pointerdown', e => {
    if (!panel.hidden && !e.composedPath().some(n => n === panel || n === aa)) fold(false);
  });
  // Escape: the card first, then the reader.
  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    if (!panel.hidden) { fold(false); aa.focus(); } else close();
  });
  // The page's own shortcuts and clicks aren't for what is read here.
  for (const type of ['keydown', 'keypress', 'keyup', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick',
                      'wheel', 'touchstart', 'touchend', 'copy', 'selectstart', 'input', 'focusin', 'focusout']) {
    host.addEventListener(type, e => e.stopPropagation(), {passive: true});
  }

  // What the person changed, for the browser to keep.
  function change(key, value) {
    config[key] = value;
    draw();
  }
  function draw() {
    const look = config.colours === 'paper' ? config.paper : config.space;
    for (const [k, v] of Object.entries(look)) dialog.style.setProperty(`--${k}`, v);
    dialog.style.setProperty('--font', `${FAMILY}, ${config.font}`);
    dialog.style.setProperty('--size', `${config.size}px`);
    dialog.style.setProperty('--width', WIDTHS[config.width] || WIDTHS.normal);
    dialog.style.setProperty('--ms', `${config.ms}ms`);
    dialog.classList.toggle('moves', config.ms > 0);
    x.title = config.closeLabel;
    x.setAttribute('aria-label', config.closeLabel);
    now.textContent = config.size;
    // Without a space, there's only paper.
    panel.querySelector('[data-of="Colours"]').hidden = !config.choose;
    less.setAttribute('aria-disabled', String(config.size <= SIZES[0]));
    more.setAttribute('aria-disabled', String(config.size >= SIZES[SIZES.length - 1]));
    for (const [list, key] of [[widths, 'width'], [colours, 'colours']]) {
      for (const b of list) {
        const on = b.dataset.value === config[key];
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      }
    }
  }
  // Loafer's own font, which this page doesn't have: handed over whole, as
  // bytes, so nothing is fetched and the page's rules on fonts don't matter.
  // Under a name of its own, so the page's text never changes with it. One
  // file an alphabet; asked for are those the article has letters of.
  const FAMILY = 'loafer-reader-font';
  let faces = [], sent = '';
  function needed() {
    if (!config.family || !config.ranges.length) { drop(); return {faces: []}; }
    if (sent === config.family) return {faces: []};
    const has = new Set();
    for (const c of dialog.textContent) has.add(c.codePointAt(0));
    const list = [];
    config.ranges.forEach((range, i) => {
      const parts = range.split(',').map(r => r.trim().replace(/^U\+/i, '').split('-').map(h => parseInt(h, 16)));
      for (const c of has) {
        // A space or a digit alone is no reason: every file has those.
        if (c > 0x40 && parts.some(([from, to = from]) => c >= from && c <= to)) { list.push(i); return; }
      }
    });
    return {faces: list};
  }
  function drop() {
    for (const f of faces) document.fonts.delete(f);
    faces = [];
    sent = '';
  }
  function take(files) {
    if (!shown) return;
    drop();
    for (const f of files) {
      const face = new FontFace(FAMILY, Uint8Array.from(atob(f.data), c => c.charCodeAt(0)),
                                {weight: f.weight || 'normal', unicodeRange: f.range});
      faces.push(face);
      document.fonts.add(face);
    }
    sent = config.family;
  }

  function open(c) {
    config = c;
    if (shown) { draw(); return needed(); }
    // Afresh each time: the page may have changed since.
    article = read();
    if (!article) return null;
    const a = el('article');
    if (article.dir) a.dir = article.dir;
    if (article.lang) a.lang = article.lang;
    const host_ = location.hostname.replace(/^www\./, '');
    a.append(el('p', 'from', [host_, article.by, article.minutes === 1 ? '1 minute' : `${article.minutes} minutes`].filter(Boolean).join(' · ')),
             el('h1', '', article.title), article.text);
    fold(false);
    dialog.replaceChildren(a, tools, panel);
    draw();
    document.documentElement.append(host);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, alone];
    dialog.showModal();
    dialog.focus({preventScroll: true});
    dialog.scrollTop = 0;
    shown = true;
    return needed();
  }
  function close() {
    if (!shown) return;
    shown = false;
    dialog.close();
    host.remove();
    dialog.replaceChildren();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== alone);
    drop();
  }
  window.__loaferReader = {
    open, close,
    update: c => {
      if (!shown) return null;
      config = c;
      draw();
      return needed();
    },
    faces: take,
    // Taken away by the page, it isn't shown any more.
    state: () => ({shown: shown && host.isConnected && dialog.open, size: config.size, width: config.width, colours: config.colours, choose: config.choose}),
  };
  return open(C);
})()
