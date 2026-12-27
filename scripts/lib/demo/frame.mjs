// The pictures set on their backgrounds, as the README's are: a window in the
// colour of its space, or its corner close up.
//   node scripts/lib/demo/frame.mjs <binary> <port> <raw dir> <out dir> [name ...]
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [BIN, PORT, RAW, OUT, ...only] = process.argv.slice(2);
const HOME = '#ead6b8', WORK = '#2b4263', LISBON = '#56b6c2', DAD = '#e06c75', BAND = '#ee9b00', THESIS = '#a06cd5', FLAT = '#98c379', FILM = 'linear-gradient(160deg, #33244d, #8a4a6b)';
const GLOSS = 'radial-gradient(circle at 22% 0%, #ffffff3b, #fff0 52%), radial-gradient(circle at 88% 100%, #0000001f, #0000 55%)';
const meta = n => JSON.parse(fs.readFileSync(`${RAW}/${n}.json`));
// A window, its own corner at x, y, |z| times its size on screen.
const win = (n, x, y, z = 1, round = 22, soft = '0 40px 90px #0000004d') => { const m = meta(n), k = z / m.scale, r = round * z;
  return `<div style="left:${x}px;top:${y}px;width:${m.win.w * k}px;height:${m.win.h * k}px;border-radius:${r}px;box-shadow:${soft}"></div>` +
    `<img src="file://${path.resolve(RAW)}/${n}.png" style="left:${x - m.win.x * k}px;top:${y - m.win.y * k}px;width:${m.w * k}px;height:${m.h * k}px">`; };
const whole = (bg, h = 820) => n => { const m = meta(n), w = m.win.w / m.scale, H = m.win.h / m.scale; return {bg, h, body: win(n, (1300 - w) / 2, (h - H) / 2 - 1)}; };
const close = (bg, z, h, x = 96, y = 72) => n => ({bg, h, body: win(n, x, y, z)});
// A small window over the main one, where it was.
const over = (bg, at) => n => { const a = at || meta(`${n}-small`).at, m = whole(bg)(n); return {...m, body: m.body + win(`${n}-small`, 72 + a[0], 64 + a[1], 1, 10, '0 24px 60px #00000059')}; };
const side = bg => n => ({bg, w: 620, h: 720, body: win(n, 40, 40)});
const FRAMES = {
  'gradient-space': whole(FILM), 'space-sheet': close(LISBON, 1.25, 820, 72, 64), 'tab-menu': close(DAD, 1.06, 820, 37, 43), 'command-bar': whole(HOME), 'settings-search': whole(THESIS),
  history: whole(FLAT), split: whole(WORK), menu: close(LISBON, 1.6, 800), 'site-controls': close(LISBON, 1.6, 800), peek: whole(HOME), 'media-player': n => { const m = meta(n), z = 1.6, H = m.win.h / m.scale * z; return {bg: BAND, h: 800, body: win(n, 96, 800 - 72 - H, z)}; },
  pip: over(THESIS), downloads: whole(FLAT), 'shared-windows': () => ({bg: HOME, h: 610, body: win('shared-windows', 28, 40, .58) + win('shared-windows-b', 602, 166, .58)}),
  breakout: whole('#1e2b4a'), private: whole('#26262a'), 'small-window': over(FLAT), profiles: whole(DAD), settings: whole(FILM), 'theme-creator': whole(THESIS),
  // docs/themes.md's: the window's left side, three in a row there.
  'theme-loafer': side('#2b7f8c'), 'theme-oxford': side('#a9a397'), 'theme-slipper': side('#b9a4e0'), 'theme-plimsoll': side('#7f93a8'), 'theme-clog': side('#ff5a3c'), 'theme-brogue': side('#1d5a33'),
  devtools: whole(WORK), 'quick-start': whole(DAD), adblock: close(HOME, 1.45, 820), 'tracker-warning': whole(HOME), sync: whole(LISBON),
};
const page = ({bg, w = 1300, h, body}) => `<!doctype html><style>body{margin:0;background:none}div,img{position:absolute}main{position:relative;display:block;width:${w}px;height:${h}px;overflow:hidden;border-radius:28px;background:${GLOSS}, ${bg}}</style><main>${body}</main>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loafer-frames-')), sleep = ms => new Promise(r => setTimeout(r, ms));
const child = spawn(BIN, ['--ozone-platform=headless', '--ozone-override-screen-size=1920,1200', '--test-type', '--disable-gpu', '--disable-features=LoaferShell', '--password-store=basic',
  '--loafer-no-animations', '--disable-audio-output', `--user-data-dir=${tmp}/profile`, `--remote-debugging-port=${PORT}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], {stdio: 'ignore'});
process.on('exit', () => { child.kill('SIGKILL'); fs.rmSync(tmp, {recursive: true, force: true}); });
let t; for (let i = 0; i < 100 && !t; i++) { try { t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(x => x.type === 'page'); } catch {} await sleep(150); }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r));
let id = 0; const waiting = new Map(); ws.addEventListener('message', e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); });
const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); setTimeout(() => r({timedOut: true}), 60000); ws.send(JSON.stringify({id, method, params})); });
await send('Emulation.setDefaultBackgroundColorOverride', {color: {r: 0, g: 0, b: 0, a: 0}});
let missing = 0;
for (const n of only.length ? only : Object.keys(FRAMES)) {
  if (!fs.existsSync(`${RAW}/${n}.json`)) { console.log(`   no picture of ${n}`); missing++; continue; }
  const f = FRAMES[n](n); fs.writeFileSync(`${tmp}/${n}.html`, page(f));
  await send('Emulation.setDeviceMetricsOverride', {width: f.w || 1300, height: f.h, deviceScaleFactor: 1.5, mobile: false});
  await send('Page.navigate', {url: `file://${tmp}/${n}.html`});
  await send('Runtime.evaluate', {awaitPromise: true, expression: `new Promise(r => { const go = () => Promise.all([...document.images].map(i => i.decode())).then(() => r(1), () => r(0)); document.readyState === 'complete' ? go() : addEventListener('load', go); })`});
  await sleep(250);
  const r = await send('Page.captureScreenshot', {format: 'webp', quality: 90, clip: {x: 0, y: 0, width: f.w || 1300, height: f.h, scale: 1}});
  fs.writeFileSync(`${OUT}/${n}.webp`, Buffer.from(r.result.data, 'base64'));
}
process.exit(missing ? 1 : 0);
