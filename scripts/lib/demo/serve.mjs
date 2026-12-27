// The made-up sites on 127.0.0.1:<port>, for screenshots.sh.
//   node scripts/lib/demo/serve.mjs <port> <key> <certificate>
import fs from 'node:fs';
import {serve} from './sites.mjs';
const [port, key, cert] = process.argv.slice(2);
await serve(Number(port), {key: fs.readFileSync(key), cert: fs.readFileSync(cert)});
console.log('up');
