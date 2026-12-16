// Loafer's Settings window (LOAF-190), for the verifiers: opened as a person
// opens it -- Ctrl+, pressed on a page -- and its page attached. Loafer's own
// settings live there now (LOAF-191), not on Chromium's page.
//
//   const s = await openSettingsWindow(port, {group: 'privacy'});
//   await s.eval(`document.querySelector('#webstore-mode-2').click(), 1`);
//   await closeSettingsWindow(s);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(150);
  }
  return null;
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  ws.addEventListener('close', () => { for (const r of pending.values()) r({}); pending.clear(); });
  const c = {
    // Opened, or given up on after 30 s: nothing in a check waits forever
    // (LOAF-169).
    ready: new Promise((ok, fail) => {
      ws.addEventListener('open', ok);
      setTimeout(() => fail(new Error(`DevTools socket never opened: ${wsUrl}`)), 30000);
    }),
    close: () => ws.close(),
    send: (method, params = {}) => new Promise(res => {
      const i = ++id;
      pending.set(i, res);
      setTimeout(() => pending.delete(i) && res({timedOut: true}), 60000);
      ws.send(JSON.stringify({id: i, method, params}));
    }),
  };
  c.eval = async expression =>
    (await c.send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true}))?.result?.result?.value;
  return c;
}

// Not the copy loaded hidden for the command bar's @settings (?index,
// LOAF-315).
const isSettings = t => (t.url || '').startsWith('chrome://loafer-settings') && !(t.url || '').includes('?index');

// The Settings window's page, opened if it isn't, on |group| if given. The
// key goes to a web page of the browser (one is opened if there is none),
// which doesn't handle it: it's the browser's.
export async function openSettingsWindow(port, {group = ''} = {}) {
  const base = `http://127.0.0.1:${port}`;
  const list = async () => (await fetch(`${base}/json/list`)).json();
  let s = (await list()).find(isSettings);
  if (!s) {
    let page = (await list()).find(t => t.type === 'page' && !(t.url || '').startsWith('chrome://') &&
                                        !(t.url || '').startsWith('devtools://'));
    if (!page) {
      page = await (await fetch(`${base}/json/new?about:blank`, {method: 'PUT'})).json();
      await sleep(800);
    }
    await fetch(`${base}/json/activate/${page.id}`);
    await sleep(300);
    const p = connect(page.webSocketDebuggerUrl);
    await p.ready;
    for (const type of ['rawKeyDown', 'keyUp']) {
      await p.send('Input.dispatchKeyEvent', {type, modifiers: 2, key: ',', code: 'Comma',
                                              windowsVirtualKeyCode: 188, nativeVirtualKeyCode: 188});
    }
    p.close();
    s = await until(async () => (await list()).find(isSettings));
    if (!s) {
      throw new Error('the Settings window did not open');
    }
  }
  const c = connect(s.webSocketDebuggerUrl);
  await c.ready;
  await until(() => c.eval(`document.documentElement.classList.contains('ready')`));
  if (group) {
    await c.eval(`document.querySelector('.group[data-group="${group}"]').click(), 1`);
    await until(() => c.eval(`!!document.querySelector('.group-page[data-group="${group}"]:not([hidden])')`));
    await sleep(500);  // its state comes from the handlers
  }
  return c;
}

export async function closeSettingsWindow(c) {
  await c.eval(`document.querySelector('#wc-close').click(), 1`);
  c.close();
  await sleep(500);
}
