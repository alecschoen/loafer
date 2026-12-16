// Loafer's motion helper (LOAF-331), shared by the sidebar, the command bar
// and site controls: chrome://resources/js/loafer_motion.js.
//
// The page's data source carries the browser's switches (loafer::motion::
// AddToSource): loaferMotionScale is 0 under --loafer-no-animations, N under
// --loafer-motion-scale=N, 1 otherwise. A page loads strings.m.js before its
// own script, so loadTimeData is filled by the time this module runs. On
// import it sets --loafer-motion-scale for loafer_motion.css's timings, and
// html.no-motion when the scale is 0.
//
// Reduced motion follows the system (prefers-reduced-motion; LOAF-328 does
// the same): an animation keeps only its opacity, as a short fade. Reduced,
// not off (Alec, LOAF-176).

import {loadTimeData} from './load_time_data.js';

// The timings, in ms, before the scale: loafer_motion.css has the same.
export const MOTION_FAST = 150;
export const MOTION = 200;
export const MOTION_TRAVEL = 300;
export const MOTION_REDUCED = 120;
export const EASE_OUT = 'cubic-bezier(.33, 1, .68, 1)';

function readScale(): number {
  if (loadTimeData.isInitialized() &&
      loadTimeData.valueExists('loaferMotionScale')) {
    const scale = Number(loadTimeData.getValue('loaferMotionScale'));
    if (Number.isFinite(scale) && scale >= 0) {
      return scale;
    }
  }
  return 1;
}

const scale = readScale();
document.documentElement.style.setProperty(
    '--loafer-motion-scale', String(scale));
document.documentElement.classList.toggle('no-motion', scale === 0);

const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');

// Whether animations run at all (not under --loafer-no-animations).
export function motionOn(): boolean {
  return scale > 0;
}

// Whether the system asks for less motion. It can change while the page is
// open: read it when an animation starts, don't keep it.
export function reducedMotion(): boolean {
  return reducedQuery.matches;
}

// Called with the new answer whenever the system's preference changes.
export function onReducedMotionChange(fn: (reduced: boolean) => void) {
  reducedQuery.addEventListener('change', () => fn(reducedQuery.matches));
}

// A length in ms, scaled: 0 under --loafer-no-animations.
export function motionMs(ms: number): number {
  return ms * scale;
}

export interface MotionOptions {
  easing?: string;
  delay?: number;
  fill?: FillMode;
  // The keyframes under reduced motion. By default each keyframe keeps only
  // its opacity, and an animation with none is skipped.
  reduced?: Keyframe[];
  // Called on the animation (full or reduced) once it starts, e.g. to keep
  // it for cancelling.
  onStart?: (animation: Animation) => void;
}

function opacityOnly(keyframes: Keyframe[]): Keyframe[]|null {
  if (!keyframes.some(k => k['opacity'] !== undefined)) {
    return null;
  }
  return keyframes.map(k => {
    const kept: Keyframe = {};
    if (k['opacity'] !== undefined) {
      kept['opacity'] = k['opacity'];
    }
    if (k.offset !== undefined) {
      kept.offset = k.offset;
    }
    return kept;
  });
}

// Runs `keyframes` on `el` over `ms` (before the scale), eased out, and
// resolves when it ends, is cancelled, or at once when there is nothing to
// run: under --loafer-no-animations, or under reduced motion when the
// animation has no fade. The element ends in its own style (no fill) unless
// options.fill says otherwise.
export function motion(
    el: Element, keyframes: Keyframe[], ms: number,
    options: MotionOptions = {}): Promise<void> {
  if (!motionOn()) {
    return Promise.resolve();
  }
  let frames: Keyframe[]|null = keyframes;
  let length = ms;
  if (reducedMotion()) {
    frames = options.reduced ?? opacityOnly(keyframes);
    length = Math.min(ms, MOTION_REDUCED);
  }
  if (!frames || frames.length === 0) {
    return Promise.resolve();
  }
  const animation = el.animate(frames, {
    duration: motionMs(length),
    delay: motionMs(options.delay ?? 0),
    easing: options.easing ?? EASE_OUT,
    fill: options.fill ?? 'none',
  });
  options.onStart?.(animation);
  return animation.finished.then(() => {}, () => {});
}
