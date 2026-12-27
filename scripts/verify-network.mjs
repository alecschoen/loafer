#!/usr/bin/env node
// Nothing talks to Google (LOAF-164): the hosts a launch resolved or
// contacted, read from Chromium's net log, and no Google one among them.
//
// Loafer doesn't take ungoogled-chromium's domain substitution (Google
// domains rewritten into dead ones, their failsafe); it relies on the
// patches' explicit blocks, e.g. block-requests.patch stopping the component
// updater's checks, and on its own guard in the network service (LOAF-633).
// This is what shows they still hold after an upgrade, in an idle browser;
// verify-google.mjs looks at one in use.
//
//   node scripts/verify-network.mjs <net-log.json> [allowed-host ...]
//
// Run by verify-sidebar.sh on a launch left idle with the component updater
// on its fast schedule (--component-updater=fast-update). The launch loads no
// outside page, so every host in the log is the browser's own doing: DoH's
// resolver is expected, nothing else is.
import fs from 'node:fs';

const [file, ...allowed] = process.argv.slice(2);
if (!file) { console.error('usage: verify-network.mjs <net-log.json> [allowed-host ...]'); process.exit(2); }

// The log is a JSON object whose "events" array is still open while the
// browser runs; a stopped browser can leave it unterminated.
const raw = fs.readFileSync(file, 'utf8').trimEnd();
let log = null, err = null;
for (const tail of ['', ']}', '}]}']) {
  try { log = JSON.parse(raw.replace(/,\s*$/, '') + tail); break; } catch (e) { err ??= e; }
}
if (!log) { console.log(`  FAIL the net log could not be read (${err.message})`); process.exit(1); }

const hosts = new Map();
const add = v => {
  if (typeof v !== 'string') return;
  const m = v.match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?\[?([^/:\]\s]+)/i);
  // Real host names only: the log also carries labels such as DoH's "(probe)".
  if (m && /^[a-z0-9.-]+\.[a-z0-9-]+$|^[0-9a-f:.]+$/i.test(m[1])) {
    hosts.set(m[1].toLowerCase(), (hosts.get(m[1].toLowerCase()) || 0) + 1);
  }
};
for (const e of log.events || []) {
  const p = e.params || {};
  for (const k of ['url', 'host', 'original_url', 'location', 'hostname']) add(p[k]);
}

const GOOGLE = /(^|\.)(google|googleapis|gstatic|gvt1|gvt2|googleusercontent|googlevideo|doubleclick|googlesyndication|googleadservices|google-analytics|youtube|ytimg|ggpht|android|chromium)\.[a-z.]+$/;
const local = h => /^(127\.|localhost$|::1$|\[::1\]$)/.test(h);
let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

const seen = [...hosts.keys()].filter(h => !local(h)).sort();
const google = seen.filter(h => GOOGLE.test(h));
check((log.events || []).length > 0, `the net log has events (${(log.events || []).length})`);
check(google.length === 0, `no Google host resolved or contacted${google.length ? `: ${google.join(', ')}` : ''}`);
const other = seen.filter(h => !GOOGLE.test(h) && !allowed.includes(h));
check(other.length === 0, `no host beyond the expected ones (${allowed.join(', ') || 'none'})${other.length ? `: ${other.join(', ')}` : ''}`);
console.log(`  (hosts seen: ${seen.join(', ') || 'none'})`);
process.exit(failures ? 1 : 0);
