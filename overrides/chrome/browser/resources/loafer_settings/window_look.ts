// The colour editor for a window dragged out of the sidebar (LOAF-276), as a
// popup in Settings: the sidebar's space sheet's own (sidebar.ts, "the
// colour field and the lightness slider" onwards) -- the field, the
// lightness slider, the preset pages, solid or gradient with both ends, the
// readability hint and its Fix, and the text -- kept to the same rules, with
// a preview in place of the sheet's live window.
import {button, el} from './rows.js';
import {contrast, darkText, mixHex, spaceVars, takesDarkText, TEXT_DARK, TEXT_LIGHT} from '//resources/js/loafer_space_colors.js';

export interface WindowLook {
  color: string;
  color2: string;  // '' for solid
  text: string;    // 'auto' | 'light' | 'dark'
}

export interface Hsl {
  h: number;  // 0..360
  s: number;  // 0..1
  l: number;  // 0..1
}

// The sheet's presets: its swatches, then the neutrals and navies.
const SWATCHES = ['#5b8def', '#e0a458', '#4fb286', '#a06cd5', '#e06c75', '#56b6c2',
                  '#c678dd', '#98c379', '#f28fad', '#8fbcbb', '#d19a66', '#61afef',
                  '#7f8c9a', '#b8c0cc', '#3d5a80', '#ee9b00'];
const PRESET_PAGES = [
  SWATCHES.slice(0, 8),
  SWATCHES.slice(8, 16),
  ['#D7DEE8', '#9AA7B8', '#6B7789', '#445061', '#232E3E', '#1C314E', '#2B2F36', '#14171C'],
];
// The sheet's readability hint and its Fix (LOAF-73).
const HINT_CONTRAST = 2.1;
const FIX_CONTRAST = 3;

export function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * c).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function hexToHsl(hex: string): Hsl {
  const c = [0, 1, 2].map(i => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255);
  const [r, g, b] = c as [number, number, number];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return {h, s, l};
}

// Hue across, saturation down, drawn at middle lightness.
function fieldColor(fx: number, fy: number): string {
  return hslToHex(fx * 360, 1 - fy, 0.5);
}

// Every hue across and every strength down, into |canvas| at |field|'s size.
export function drawField(field: HTMLElement, canvas: HTMLCanvasElement) {
  const w = field.clientWidth, h = field.clientHeight;
  if (!w || !h) {
    return;
  }
  const scale = window.devicePixelRatio || 1;
  const cw = Math.round(w * scale), ch = Math.round(h * scale);
  if (canvas.width === cw && canvas.height === ch) {
    return;
  }
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const hex = fieldColor(x / (cw - 1), y / (ch - 1));
      const i = (y * cw + x) * 4;
      img.data[i] = parseInt(hex.slice(1, 3), 16);
      img.data[i + 1] = parseInt(hex.slice(3, 5), 16);
      img.data[i + 2] = parseInt(hex.slice(5, 7), 16);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function seg(id: string, choices: Array<[string, string]>, attr: string): HTMLElement {
  const box = el('div', 'seg');
  box.id = id;
  for (const [value, label] of choices) {
    const b = el('button', '', label);
    b.dataset[attr] = value;
    box.append(b);
  }
  return box;
}

// Opens the editor on |start|; resolves with the look saved, or null.
export function editWindowLook(start: WindowLook): Promise<WindowLook|null> {
  return new Promise(resolve => {
    const d = {
      color: start.color,
      color2: start.color2,
      text: start.text || 'auto',
      hsl: hexToHsl(start.color),
      hsl2: start.color2 ? hexToHsl(start.color2) : null as Hsl|null,
      stop: 1 as 1|2,
    };
    let page = 0;

    const shade = el('div', 'dialog-shade');
    shade.id = 'window-look-dialog';
    const box = el('div', 'dialog dialog-wide wl');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Colour of a new window');

    const preview = el('div', 'wl-preview');
    preview.id = 'window-look-preview';
    preview.append(el('span', 'wl-preview-name', 'New window'));

    const field = el('div', 'wl-field');
    field.id = 'window-look-field';
    field.title = 'Colour across, light to dark down';
    const canvas = el('canvas');
    const dot = el('span', 'wl-dot');
    const dot2 = el('span', 'wl-dot');
    field.append(canvas, dot, dot2);
    const slider = el('div', 'wl-slider');
    slider.id = 'window-look-slider';
    slider.title = 'Dark to light';
    const knob = el('span', 'wl-knob');
    slider.append(knob);

    const presets = el('div', 'wl-presets');
    const prev = el('button', 'wl-pg', '‹');
    prev.setAttribute('aria-label', 'Previous colours');
    const next = el('button', 'wl-pg', '›');
    next.setAttribute('aria-label', 'More colours');
    next.id = 'window-look-next';
    const swatches = el('div', 'wl-swatches');
    swatches.id = 'window-look-swatches';
    presets.append(prev, swatches, next);

    const fill = seg('window-look-fill', [['solid', 'Solid'], ['gradient', 'Gradient']], 'fill');
    const ends = el('div', 'wl-ends');
    for (const n of ['1', '2']) {
      const e = el('button', 'wl-end', n);
      e.dataset['stop'] = n;
      e.setAttribute('aria-label', n === '1' ? 'First colour' : 'Second colour');
      ends.append(e);
    }
    const fillRow = el('div', 'wl-fill-row');
    fillRow.append(fill, ends);

    const hint = el('div', 'wl-hint');
    hint.id = 'window-look-hint';
    const hintMsg = el('span', 'wl-hint-msg');
    const fix = el('button', '', 'Fix');
    fix.id = 'window-look-fix';
    fix.title = 'Change that end\'s lightness just enough to read';
    hint.append(hintMsg, fix);

    const textMode = seg('window-look-text', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], 'mode');

    const cancel = button('Cancel', () => done(null), 'window-look-cancel');
    const save = button('Save', () => done({color: d.color, color2: d.color2, text: d.text}), 'window-look-save');
    save.classList.add('primary');
    const bar = el('div', 'dialog-buttons');
    bar.append(cancel, save);

    // The hint lives in the preview, whose height is fixed: shown or not, it
    // moves nothing in the popup (Alec, 2026-10-16: a row of its own made
    // the popup jump as it came and went).
    preview.append(hint);
    box.append(el('h3', 'dialog-title', 'Colour of a new window'), preview,
               el('div', 'wl-label', 'Colour'), field, slider, presets, fillRow,
               el('div', 'wl-label', 'Text'), textMode, bar);
    shade.append(box);

    // --- the editing, as the sheet does it ------------------------------------
    const activeEnd = (): Hsl => (d.stop === 2 && d.hsl2 ? d.hsl2 : d.hsl);
    const setEnd = (c: Hsl, hex = hslToHex(c.h, c.s, c.l)) => {
      if (d.stop === 2 && d.hsl2) {
        d.hsl2 = c;
        d.color2 = hex;
      } else {
        d.hsl = c;
        d.color = hex;
      }
      show();
    };
    const textColour = () =>
        (darkText(d.color, d.text, d.color2) ? TEXT_DARK : TEXT_LIGHT);
    const worstEnd = (): {end: 1|2, contrast: number} => {
      const t = textColour();
      const one = contrast(t, d.color), two = contrast(t, d.color2), mid = contrast(t, mixHex(d.color, d.color2));
      return {end: one <= two ? 1 : 2, contrast: Math.min(one, two, mid)};
    };
    const placeDot = (e: HTMLElement, c: Hsl|null, hex: string) => {
      e.hidden = !c;
      if (c) {
        e.style.left = `${(c.h / 360) * 100}%`;
        e.style.top = `${(1 - c.s) * 100}%`;
        e.style.background = hex;
      }
    };
    const renderPresets = () => {
      const current = (d.stop === 2 ? d.color2 : d.color).toLowerCase();
      swatches.replaceChildren(...PRESET_PAGES[page]!.map(c => {
        const b = el('button', 'wl-swatch' + (c.toLowerCase() === current ? ' on' : ''));
        b.style.background = c;
        b.title = c;
        b.dataset['color'] = c.toLowerCase();
        b.addEventListener('click', () => setEnd(hexToHsl(c), c));
        return b;
      }));
    };
    const show = () => {
      for (const [k, v] of spaceVars(d.color, d.text, d.color2)) {
        preview.style.setProperty(k, v);
      }
      placeDot(dot, d.hsl, d.color);
      placeDot(dot2, d.hsl2, d.color2);
      dot.classList.toggle('active', !!d.hsl2 && d.stop === 1);
      dot2.classList.toggle('active', !!d.hsl2 && d.stop === 2);
      const end = activeEnd();
      slider.style.background = `linear-gradient(to right, #000, ${hslToHex(end.h, end.s, 0.5)}, #fff)`;
      knob.style.left = `${end.l * 100}%`;
      knob.style.background = d.stop === 2 && d.hsl2 ? d.color2 : d.color;
      ends.hidden = !d.hsl2;
      for (const e of ends.querySelectorAll<HTMLElement>('button')) {
        const two = e.dataset['stop'] === '2';
        const hex = two ? d.color2 : d.color;
        e.style.background = hex;
        e.style.color = hex && takesDarkText(hex) ? TEXT_DARK : TEXT_LIGHT;
        e.classList.toggle('on', (d.stop === 2) === two);
      }
      const weak = d.hsl2 ? worstEnd() : null;
      hint.hidden = !weak || weak.contrast >= HINT_CONTRAST;
      if (weak && !hint.hidden) {
        hintMsg.textContent = `Hard to read at the ${weak.end === 1 ? 'top' : 'bottom'}`;
      }
      renderPresets();
      for (const b of textMode.querySelectorAll<HTMLElement>('button')) {
        b.classList.toggle('on', b.dataset['mode'] === d.text);
      }
      for (const b of fill.querySelectorAll<HTMLElement>('button')) {
        b.classList.toggle('on', (b.dataset['fill'] === 'gradient') === !!d.color2);
      }
    };

    const pickAt = (e: PointerEvent) => {
      const r = field.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      const l = activeEnd().l;
      setEnd({h: fx * 360, s: 1 - fy, l: l < 0.08 || l > 0.92 ? 0.5 : l});
    };
    field.addEventListener('pointerdown', e => {
      if (e.button !== 0) {
        return;
      }
      if (d.hsl2) {
        const near = (x: HTMLElement) => {
          const r = x.getBoundingClientRect();
          return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
        };
        d.stop = near(dot2) < near(dot) ? 2 : 1;
      }
      field.setPointerCapture(e.pointerId);
      pickAt(e);
    });
    field.addEventListener('pointermove', e => {
      if (field.hasPointerCapture(e.pointerId)) {
        pickAt(e);
      }
    });
    const slideAt = (e: PointerEvent) => {
      const r = slider.getBoundingClientRect();
      setEnd({...activeEnd(), l: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))});
    };
    slider.addEventListener('pointerdown', e => {
      if (e.button !== 0) {
        return;
      }
      slider.setPointerCapture(e.pointerId);
      slideAt(e);
    });
    slider.addEventListener('pointermove', e => {
      if (slider.hasPointerCapture(e.pointerId)) {
        slideAt(e);
      }
    });
    const flip = (by: number) => {
      page = (page + by + PRESET_PAGES.length) % PRESET_PAGES.length;
      renderPresets();
    };
    prev.addEventListener('click', () => flip(-1));
    next.addEventListener('click', () => flip(1));
    for (const b of textMode.querySelectorAll<HTMLElement>('button')) {
      b.addEventListener('click', () => {
        d.text = b.dataset['mode']!;
        show();
      });
    }
    // A gradient starts from the solid colour and a second one 40 degrees
    // round the hue, a little darker; switching to it chooses that end.
    for (const b of fill.querySelectorAll<HTMLElement>('button')) {
      b.addEventListener('click', () => {
        if (b.dataset['fill'] === 'gradient' && !d.hsl2) {
          const {h, s, l} = d.hsl;
          d.hsl2 = {h: (h + 40) % 360, s: Math.max(s, 0.45), l: Math.min(0.8, Math.max(0.2, l - 0.1))};
          d.color2 = hslToHex(d.hsl2.h, d.hsl2.s, d.hsl2.l);
          d.stop = 2;
        } else if (b.dataset['fill'] === 'solid') {
          d.hsl2 = null;
          d.color2 = '';
          d.stop = 1;
        }
        show();
      });
    }
    for (const e of ends.querySelectorAll<HTMLElement>('button')) {
      e.addEventListener('click', () => {
        d.stop = e.dataset['stop'] === '2' ? 2 : 1;
        show();
      });
    }
    fix.addEventListener('click', () => {
      if (!d.hsl2) {
        return;
      }
      const {end} = worstEnd();
      const t = textColour();
      const c = end === 2 ? d.hsl2 : d.hsl;
      const readable = (l: number) => contrast(t, hslToHex(c.h, c.s, l)) >= FIX_CONTRAST;
      let lo = c.l, hi = t === TEXT_LIGHT ? 0 : 1;
      if (!readable(hi)) {
        return;
      }
      for (let i = 0; i < 20; i++) {
        const m = (lo + hi) / 2;
        if (readable(m)) {
          hi = m;
        } else {
          lo = m;
        }
      }
      d.stop = end;
      setEnd({...c, l: hi});
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    };
    function done(look: WindowLook|null) {
      document.removeEventListener('keydown', onKey, true);
      shade.remove();
      resolve(look);
    }
    shade.addEventListener('click', e => {
      if (e.target === shade) {
        done(null);
      }
    });
    document.addEventListener('keydown', onKey, true);
    (document.getElementById('win') || document.body).append(shade);
    // The field is drawn once it has a size, in the shown dialog.
    requestAnimationFrame(() => {
      drawField(field, canvas);
      show();
    });
    show();
    save.focus();
  });
}
