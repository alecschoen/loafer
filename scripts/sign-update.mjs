#!/usr/bin/env node
// Loafer's update manifest (LOAF-498): latest.json, naming a release's
// installer and its Arch package (LOAF-602) with their sizes and SHA-256, and latest.json.sig, its Ed25519
// signature. Both go on the release beside the installer; Loafer on Windows
// fetches them from the latest release, checks the signature against the
// keys built into it (overrides/chrome/browser/ui/loafer/update/
// update_service.cc), and only then the installer against them.
//
//   node scripts/sign-update.mjs --make-key <private.pem>
//       makes the release key -- once, by the maintainer -- writes the
//       private half (mode 600, refusing to overwrite) and prints the
//       public half's line for kPublicKeys.
//   node scripts/sign-update.mjs --key <private.pem> --out <dir>
//       --version 1.0.1 --windows-version 1.0.1.0 --tag v1.0.1
//       --win-x64 <Loafer-1.0.1-setup.exe>
//       [--arch-x64 <loafer-1.0.1-1-x86_64.pkg.tar.zst>]
//       [--chromium 159.0.8154.59]
//       [--notes <text>]
//       writes <dir>/latest.json and <dir>/latest.json.sig.
//   node scripts/sign-update.mjs --check <dir> --keys-from <update_service.cc>
//       checks <dir>'s latest.json as Loafer will, against the keys in
//       kPublicKeys as built (LOAF-497): its signature, then every file it
//       names, in <dir>, by size and SHA-256. Exit 0 only when all hold.
//
// What is signed: "loafer-update-v1", a zero byte, then latest.json as
// written, byte for byte. A test makes its own key for the run with
// makeKeyPair() below and passes the public half with --loafer-update-key.

import {createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify} from 'node:crypto';
import {createReadStream, existsSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const LABEL = 'loafer-update-v1';

// {privatePem, publicBase64}: the raw 32-byte public key in base64, as
// Loafer reads it.
export function makeKeyPair() {
  const {privateKey, publicKey} = generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey.export({type: 'pkcs8', format: 'pem'}),
    publicBase64: publicBase64(publicKey),
  };
}

function publicBase64(publicKey) {
  const jwk = publicKey.export({format: 'jwk'});
  return Buffer.from(jwk.x, 'base64url').toString('base64');
}

export function signManifest(body, privatePem) {
  const message = Buffer.concat([Buffer.from(LABEL), Buffer.from([0]), Buffer.from(body)]);
  return sign(null, message, createPrivateKey(privatePem)).toString('base64');
}

export async function fileEntry(path) {
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    createReadStream(path).on('data', d => hash.update(d)).on('end', resolve).on('error', reject);
  });
  return {name: basename(path), size: statSync(path).size, sha256: hash.digest('hex')};
}

// The manifest's text: {version, windows_version, tag, chromium, notes,
// files: {"win-x64": {name, size, sha256}, ...}}.
export function manifestText({version, windowsVersion, tag, chromium = '', notes = '', files}) {
  return JSON.stringify({version, windows_version: windowsVersion, tag, chromium, notes, files},
                        null, 2) + '\n';
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      throw new Error(`unexpected ${a}`);
    }
    out[a.slice(2)] = argv[++i];
  }
  return out;
}

// The keys in update_service.cc's kPublicKeys, the empty slots left out.
export function keysFrom(source) {
  const m = /kPublicKeys\[\]\s*=\s*\{([^}]*)\}/.exec(source);
  if (!m) {
    throw new Error('no kPublicKeys in it');
  }
  return [...m[1].matchAll(/"([^"]*)"/g)].map(x => x[1]).filter(Boolean);
}

export function verifyManifest(body, sigBase64, keys) {
  const message = Buffer.concat([Buffer.from(LABEL), Buffer.from([0]), Buffer.from(body)]);
  const sig = Buffer.from(sigBase64.trim(), 'base64');
  return keys.find(k => {
    const x = Buffer.from(k, 'base64').toString('base64url');
    const key = createPublicKey({key: {kty: 'OKP', crv: 'Ed25519', x}, format: 'jwk'});
    return verify(null, message, key, sig);
  });
}

async function check(dir, keysFile) {
  const keys = keysFrom(readFileSync(keysFile, 'utf8'));
  if (!keys.length) {
    throw new Error(`no public key in ${keysFile}'s kPublicKeys: the browser could check nothing`);
  }
  const body = readFileSync(join(dir, 'latest.json'));
  const by = verifyManifest(body, readFileSync(join(dir, 'latest.json.sig'), 'utf8'), keys);
  if (!by) {
    throw new Error('latest.json.sig matches none of kPublicKeys');
  }
  console.log(`ok   latest.json signed by ${by}`);
  const files = JSON.parse(body).files || {};
  if (!Object.keys(files).length) {
    throw new Error('latest.json names no files');
  }
  for (const [kind, want] of Object.entries(files)) {
    const got = await fileEntry(join(dir, want.name));
    if (got.size !== want.size || got.sha256 !== want.sha256) {
      throw new Error(`${kind}: ${want.name} isn't the file latest.json names`);
    }
    console.log(`ok   ${kind}: ${want.name}, ${got.size} bytes, its SHA-256`);
  }
}

async function main() {
  const a = args(process.argv.slice(2));
  if (a['check']) {
    if (!a['keys-from']) {
      throw new Error('--keys-from <update_service.cc> is needed');
    }
    await check(a['check'], a['keys-from']);
    return;
  }
  if (a['make-key']) {
    const path = a['make-key'];
    if (existsSync(path)) {
      throw new Error(`${path} exists; a release key is never replaced by accident`);
    }
    const {privatePem, publicBase64: pub} = makeKeyPair();
    writeFileSync(path, privatePem, {mode: 0o600});
    console.log(`private key written to ${path} (keep it out of every repository)`);
    console.log(`public key, for kPublicKeys in update_service.cc:\n    "${pub}",`);
    return;
  }
  for (const k of ['key', 'out', 'version', 'windows-version', 'tag', 'win-x64']) {
    if (!a[k]) {
      throw new Error(`--${k} is needed`);
    }
  }
  const privatePem = readFileSync(a['key'], 'utf8');
  const body = manifestText({
    version: a['version'], windowsVersion: a['windows-version'], tag: a['tag'],
    chromium: a['chromium'] || '', notes: a['notes'] || '',
    files: {'win-x64': await fileEntry(a['win-x64']),
            ...(a['arch-x64'] ? {'arch-x64': await fileEntry(a['arch-x64'])} : {})},
  });
  writeFileSync(join(a['out'], 'latest.json'), body);
  writeFileSync(join(a['out'], 'latest.json.sig'), signManifest(body, privatePem) + '\n');
  const pub = publicBase64(createPublicKey(createPrivateKey(privatePem)));
  console.log(`latest.json and latest.json.sig written to ${a['out']}, signed by ${pub}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => {
    console.error(`sign-update: ${e.message}`);
    process.exit(1);
  });
}
