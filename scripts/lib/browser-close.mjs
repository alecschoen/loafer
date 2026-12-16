// Quits the browser on a DevTools port as a person does (LOAF-165):
// Browser.close, the same path as the window's close button on the last
// window. Exits 0 once the request is sent, 1 if the port doesn't answer.
//
//   node scripts/lib/browser-close.mjs <devtools port>
const [port] = process.argv.slice(2);
if (!port) { console.error('usage: browser-close.mjs <devtools port>'); process.exit(2); }
try {
  const {webSocketDebuggerUrl} = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.send(JSON.stringify({id: 1, method: 'Browser.close'}));
  // The browser closes the socket as it goes; don't wait for an answer.
  await new Promise(r => { ws.onclose = r; setTimeout(r, 2000); });
  process.exit(0);
} catch {
  process.exit(1);
}
