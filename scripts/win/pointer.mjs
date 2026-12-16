// The real pointer in the win11 VM (LOAF-473), for what DevTools' mouse
// can't do there. A tab dragged out of the sidebar is Windows' own drag
// (DoDragDrop, LoaferSidebarPageHandler::RunOsDrag), which follows the real
// mouse button: DevTools' events never reach it, so the drag ends at once
// wherever the real pointer happens to be, or waits for a release that
// never comes. On Linux the checks run headless, with no desktop drag: the
// sidebar's page drags on its own, and DevTools' mouse is enough.
//
//   const at = await screenOrigin(sidebar)   where the page's (0, 0) is on
//                                             the screen, in pixels
//   await realDrag([[x0, y0], [x1, y1], ...]) a drag through those screen
//                                             points, pressed and let go
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sessionRun, lastJson} from './vm-ssh.mjs';

const PROBE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'probe.ps1'), 'utf8');
export async function probe(body, timeout = 60000) {
  const r = await sessionRun(`${PROBE}\r\n${body}`, {timeout});
  return lastJson(r.out);
}

// The page |c| (anything with eval(expression) answering its value) asked
// where the real pointer, put over it, landed. |guess| is a point in the
// page, in its own pixels, where it surely is: the window's own position
// doesn't say where in it the page sits.
export async function screenOrigin(c, guess = null) {
  const g = await c.eval(`({x: screenX, y: screenY, w: innerWidth, h: innerHeight, dpr: devicePixelRatio})`);
  const at = guess || {x: Math.round(g.w / 2), y: Math.round(g.h / 2)};
  await c.eval(`(window.__loaferAt = null, addEventListener('mousemove', e => {
      window.__loaferAt = {x: e.screenX - e.clientX, y: e.screenY - e.clientY}; }, {once: true}), 1)`);
  // A window's top-left plus the guess, near enough to land in the page:
  // the frame around it is a few pixels at most.
  // From a few pixels off: a pointer already there (the last call's) moves
  // nowhere, and the page hears nothing.
  const x = Math.round((g.x + at.x) * g.dpr), y = Math.round((g.y + at.y + 40) * g.dpr);
  await probe(`[LoaferProbe]::ScreenMove(${x - 3}, ${y - 3}); Start-Sleep -Milliseconds 100; [LoaferProbe]::ScreenMove(${x}, ${y}); Out-Json @{moved = $true}`);
  for (let i = 0; i < 20; i++) {
    const o = await c.eval('window.__loaferAt');
    if (o) return {x: Math.round(o.x * g.dpr), y: Math.round(o.y * g.dpr), dpr: g.dpr};
    await new Promise(r => setTimeout(r, 100));
  }
  return null;
}

// A drag with the real pointer through |points|, screen pixels: pressed at
// the first, let go at the last, |steps| moves |ms| apart between each two.
export async function realDrag(points, {steps = 16, ms = 30} = {}) {
  const flat = points.flatMap(([x, y]) => [Math.round(x), Math.round(y)]).join(',');
  return !!await probe(`[LoaferProbe]::Drag(@(${flat}), ${steps}, ${ms}); Out-Json @{dragged = $true}`);
}

// From a page's own pixels to the screen's, by its origin.
export const toScreen = (o, x, y) => [o.x + Math.round(x * o.dpr), o.y + Math.round(y * o.dpr)];
