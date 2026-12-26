// A colour to choose: a sample and its name, and pressed, a small editor under
// it in the window's own colours -- the field, dark to light, and the colour as
// text -- where Chromium's own colour popup is a white card. The field and the
// slider are the window look's (window_look.ts).
import {el} from './rows.js';
import {drawField, hexToHsl, hslToHex} from './window_look.js';
import type {Hsl} from './window_look.js';

export interface ColourButton {
  el: HTMLElement;
  set(hex: string): void;
}

let close: (() => void)|null = null;
export function closeColour() {
  close?.();
}
export function colourOpen(): boolean {
  return !!close;
}

export function colourButton(id: string, label: string, onChange: (hex: string) => void): ColourButton {
  let hex = '#000000';
  const b = el('button', 'colour');
  b.id = id;
  b.setAttribute('aria-haspopup', 'dialog');
  const sample = el('span', 'colour-sample');
  b.append(sample, el('span', '', label));
  const paint = () => {
    sample.style.background = hex;
    b.setAttribute('aria-label', `${label}, ${hex}`);
  };
  b.addEventListener('click', () => {
    const open = b.getAttribute('aria-expanded') === 'true';
    closeColour();
    if (!open) {
      edit(b, label, hex, now => {
        hex = now;
        paint();
        onChange(now);
      });
    }
  });
  return {
    el: b,
    set: now => {
      hex = now;
      paint();
    },
  };
}

function edit(from: HTMLElement, label: string, start: string, onPick: (hex: string) => void) {
  let c = hexToHsl(start);
  const pop = el('div', 'colour-pop');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', label);

  const field = el('div', 'wl-field'), canvas = el('canvas'), dot = el('span', 'wl-dot');
  field.append(canvas, dot);
  const slider = el('div', 'wl-slider'), knob = el('span', 'wl-knob');
  slider.append(knob);
  for (const [e, name] of [[field, 'Hue and strength'], [slider, 'Dark to light']] as const) {
    e.tabIndex = 0;
    e.setAttribute('role', 'slider');
    e.setAttribute('aria-label', name);
  }
  const text = el('input', 'field');
  text.maxLength = 7;
  text.spellcheck = false;
  text.setAttribute('aria-label', 'The colour as text, like #1e2b4a');
  pop.append(field, slider, text);

  const show = (hex: string) => {
    dot.style.left = `${(c.h / 360) * 100}%`;
    dot.style.top = `${(1 - c.s) * 100}%`;
    dot.style.background = knob.style.background = hex;
    slider.style.background = `linear-gradient(to right, #000, ${hslToHex(c.h, c.s, .5)}, #fff)`;
    knob.style.left = `${c.l * 100}%`;
    field.setAttribute('aria-valuetext', hex);
    field.setAttribute('aria-valuenow', String(Math.round(c.h)));
    field.setAttribute('aria-valuemax', '360');
    slider.setAttribute('aria-valuenow', String(Math.round(c.l * 100)));
    if (document.activeElement !== text) {
      text.value = hex;
    }
  };
  const unit = (n: number) => Math.min(1, Math.max(0, n));
  const pick = (now: Hsl) => {
    c = {h: Math.min(360, Math.max(0, now.h)), s: unit(now.s), l: unit(now.l)};
    const hex = hslToHex(c.h, c.s, c.l);
    show(hex);
    onPick(hex);
  };
  // Black and white have no hue to see: a hue picked on one starts halfway.
  const seen = () => c.l < .08 || c.l > .92 ? .5 : c.l;
  const drag = (e: HTMLElement, at: (x: number, y: number) => Hsl) => {
    const move = (p: PointerEvent) => {
      const r = e.getBoundingClientRect();
      pick(at(unit((p.clientX - r.left) / r.width), unit((p.clientY - r.top) / r.height)));
    };
    e.addEventListener('pointerdown', p => {
      if (p.button === 0) {
        e.setPointerCapture(p.pointerId);
        move(p);
      }
    });
    e.addEventListener('pointermove', p => {
      if (e.hasPointerCapture(p.pointerId)) {
        move(p);
      }
    });
  };
  drag(field, (x, y) => ({h: x * 360, s: 1 - y, l: seen()}));
  drag(slider, x => ({...c, l: x}));
  const keys = (e: HTMLElement, steps: {[key: string]: () => Hsl}) => {
    e.addEventListener('keydown', k => {
      const step = steps[k.key];
      if (step) {
        k.preventDefault();
        pick(step());
      }
    });
  };
  keys(field, {
    ArrowLeft: () => ({h: c.h - 5, s: c.s, l: seen()}),
    ArrowRight: () => ({h: c.h + 5, s: c.s, l: seen()}),
    ArrowUp: () => ({h: c.h, s: c.s + .05, l: seen()}),
    ArrowDown: () => ({h: c.h, s: c.s - .05, l: seen()}),
  });
  const lightness = (by: number) => () => ({...c, l: c.l + by});
  keys(slider, {
    ArrowLeft: lightness(-.02), ArrowDown: lightness(-.02),
    ArrowRight: lightness(.02), ArrowUp: lightness(.02),
  });
  text.addEventListener('input', () => {
    const typed = text.value.trim().toLowerCase().replace(/^#?/, '#');
    if (/^#[0-9a-f]{6}$/.test(typed)) {
      c = hexToHsl(typed);
      show(typed);
      onPick(typed);
    }
  });

  const outside = (e: Event) => {
    if (!pop.contains(e.target as Node) && !from.contains(e.target as Node)) {
      done();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || (e.key === 'Enter' && pop.contains(e.target as Node))) {
      e.preventDefault();
      e.stopPropagation();
      done();
      from.focus();
    }
  };
  const done = () => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    document.removeEventListener('scroll', scrolled, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', done);
    pop.remove();
    from.removeAttribute('aria-expanded');
    close = null;
  };
  // A scroll made before it opened says so only now: what counts is whether
  // the sample has gone from where it was.
  const top = from.getBoundingClientRect().top;
  const scrolled = () => {
    if (Math.abs(from.getBoundingClientRect().top - top) >= 1) {
      done();
    }
  };
  close = done;
  from.setAttribute('aria-expanded', 'true');
  const win = document.getElementById('win')!;
  win.append(pop);
  // Under the sample, or over it where there is no room.
  const at = from.getBoundingClientRect(), w = win.getBoundingClientRect(), p = pop.getBoundingClientRect();
  const below = at.bottom + 6;
  pop.style.left = `${Math.min(at.left, w.right - p.width - 12) - w.left}px`;
  pop.style.top = `${(below + p.height > w.bottom - 12 ? Math.max(w.top + 12, at.top - p.height - 6) : below) - w.top}px`;
  drawField(field, canvas);
  show(start);
  field.focus({preventScroll: true});
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  document.addEventListener('scroll', scrolled, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', done);
}
