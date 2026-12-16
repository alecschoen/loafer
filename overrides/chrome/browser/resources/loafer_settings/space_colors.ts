// A space's colours as the sidebar paints them (LOAF-73, LOAF-76): kept to
// sidebar.ts's accentVars() and autoDarkText() -- the same rule, so Settings
// wears exactly the sidebar's colours. Change both together, and the history
// page's copy (loafer_history/space_colors.ts, LOAF-283).

export const TEXT_LIGHT = '#FFFFFF';
export const TEXT_DARK = '#0E1621';

export function luminance(hex: string): number {
  const v = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * v(0) + 0.7152 * v(1) + 0.0722 * v(2);
}

export function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function mixHex(a: string, b: string): string {
  const ch = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map(i => Math.round((ch(a, i) + ch(b, i)) / 2)
                                      .toString(16).padStart(2, '0')).join('');
}

function worstContrast(text: string, color: string, color2: string): number {
  const stops = color2 ? [color, mixHex(color, color2), color2] : [color];
  return Math.min(...stops.map(c => contrast(text, c)));
}

export function autoDarkText(color: string, color2: string): boolean {
  const dark = (c: string) => luminance(c) > 0.45;
  if (!color2 || dark(color) === dark(color2)) {
    return dark(color2 ? mixHex(color, color2) : color);
  }
  return worstContrast(TEXT_DARK, color, color2) > worstContrast(TEXT_LIGHT, color, color2);
}

// LOAF-356: a white glow can't show on a colour with no room left to get
// whiter -- every channel at 240 or more, on either end of a gradient
// (brightness is the wrong test: a lemon yellow is bright, its blue has
// room). There the field and hover are a faint dark tint, and the pill a
// white card lifted by a shadow, as Zen draws its selected tab.
function nearWhite(hex: string): boolean {
  const h = hex.replace('#', '');
  return h.length === 6 && [0, 2, 4].every(i => parseInt(h.slice(i, i + 2), 16) >= 240);
}

// The CSS variables for a space: the sidebar's, plus --window, the window's
// own paint (a gradient's two ends at 165 degrees, as the browser paints a
// window).
export function spaceVars(color: string, text = 'auto', color2 = ''): Array<[string, string]> {
  const base = color2 ? mixHex(color, color2) : color;
  const light = text === 'dark' || (text !== 'light' && autoDarkText(color, color2));
  const white = nearWhite(color) || (!!color2 && nearWhite(color2));
  const on = light ? TEXT_DARK : TEXT_LIGHT;
  return [
    ['--window', color2 ? `linear-gradient(165deg, ${color}, ${color2})` : color],
    ['--accent', base],
    ['--navy', base],
    ['--on', on],
    ['--text', on],
    ['--text-dim', `color-mix(in srgb, ${on} 62%, transparent)`],
    ['--pill', white ? '#ffffff' : light ? 'rgba(255, 255, 255, .72)' : 'rgba(255, 255, 255, .16)'],
    ['--field', white ? 'rgba(14, 22, 33, .06)' : light ? 'rgba(255, 255, 255, .34)' : 'rgba(255, 255, 255, .08)'],
    ['--hover', white ? 'rgba(14, 22, 33, .05)' : light ? 'rgba(255, 255, 255, .26)' : 'rgba(255, 255, 255, .07)'],
    ['--line', light ? 'rgba(0, 0, 0, .14)' : 'rgba(255, 255, 255, .14)'],
    ['--lift', white ? '0 1px 3px rgba(0, 0, 0, .18), 0 0 0 .5px rgba(0, 0, 0, .10)' :
               light ? '0 1px 2px rgba(0, 0, 0, .12)' : '0 1px 2px rgba(0, 0, 0, .4)'],
    ['--warn', light ? '#8a4310' : '#ffd8a8'],
  ];
}
