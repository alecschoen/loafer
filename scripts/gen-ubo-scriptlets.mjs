#!/usr/bin/env node
// uBlock Origin's scriptlets as adblock-rust's resources (LOAF-384): the code
// a list's `##+js(name, args)` rule runs in a page, from uBO's own source at
// a pinned release, written as the JSON adblock-rust's `use_resources` reads.
//
//   node scripts/gen-ubo-scriptlets.mjs <uBlock source dir> <out.json>
//
// uBO keeps its scriptlets as ES modules (src/js/resources/scriptlets.js
// exports `builtinScriptlets`); adblock-rust 0.13 reads the function style
// they're written in: a scriptlet's content is its `function name(...)`
// source, its helpers ("*.fn") are `fn/javascript` resources named as its
// dependencies, and the engine writes the call with the rule's arguments.
// uBO's "trusted" scriptlets (requiresTrust: setting cookies, rewriting
// responses) get permission bit 1, which only uBO's own lists are given
// (adblock_lists.cc); EasyList's rules can't call them. Those uBO runs in an
// isolated world run in the page's own here, as in Brave: adblock-rust's
// injected script is one, for one world.
//
// The output is GPLv3, as uBO is, and ships beside the binary as data
// (adblock/third_party/ublock/), never compiled into Loafer's own code.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [src, out] = process.argv.slice(2);
if (!src || !out) {
  console.error('usage: gen-ubo-scriptlets.mjs <uBlock source dir> <out.json>');
  process.exit(2);
}
const module = path.join(src, 'src', 'js', 'resources', 'scriptlets.js');
const {builtinScriptlets} = await import(pathToFileURL(module).href);
if (!Array.isArray(builtinScriptlets) || builtinScriptlets.length < 50) {
  console.error(`gen-ubo-scriptlets: ${module} gave ${builtinScriptlets?.length} scriptlets`);
  process.exit(1);
}

const TRUSTED = 1;
// A dependency by name. registerScriptlet() names the ones registered before
// the scriptlet using them; one registered after is still its function here.
function depName(s, d) {
  const name = typeof d === 'function' ? d.details?.name : d;
  if (typeof name !== 'string') {
    console.error(`gen-ubo-scriptlets: ${s.name} has a dependency with no name`);
    process.exit(1);
  }
  return name;
}
const resources = [];
let isolated = 0;
const unnamed = [];
for (const s of builtinScriptlets) {
  // uBO runs these in an isolated world, out of the page's reach; adblock-
  // rust has no worlds, so Loafer runs them in the page's own, as Brave does.
  // YouTube's fixes need some (rpnt, rmnt).
  if (s.world === 'ISOLATED') {
    isolated++;
  }
  const source = s.fn.toString();
  // As uBO's own scriptlet-filtering-core.js does it: a helper ("*.fn") is
  // put in the page as it's written -- a function, an async one, a class --
  // and a scriptlet is called by its function's name, which only a source
  // starting "function name(" gives (adblock-rust's test is the same). One
  // that doesn't is left out and counted.
  const helper = s.name.endsWith('.fn');
  if (!helper && !/^function\s+[^\s(]+\s*\(/.test(source)) {
    unnamed.push(s.name);
    continue;
  }
  resources.push({
    name: s.name,
    aliases: s.aliases ?? [],
    kind: {mime: helper ? 'fn/javascript' : 'application/javascript'},
    content: Buffer.from(source).toString('base64'),
    ...(s.dependencies?.length ? {dependencies: s.dependencies.map(d => depName(s, d))} : {}),
    ...(s.requiresTrust ? {permission: TRUSTED} : {}),
  });
}
fs.writeFileSync(out, JSON.stringify(resources));
const helpers = resources.filter(r => r.kind.mime === 'fn/javascript').length;
const trusted = resources.filter(r => r.permission).length;
console.log(`gen-ubo-scriptlets: ${resources.length - helpers} scriptlets, ${helpers} helpers, ` +
            `${trusted} trusted, ${isolated} of uBO's isolated world in the page's -> ${out}`);
if (unnamed.length) {
  console.log(`gen-ubo-scriptlets: left out, no "function name(": ${unnamed.join(', ')}`);
}
