// Loafer's themes as the browser has them (LOAF-594): the JSON written into
// overrides/chrome/browser/ui/color/loafer_themes.cc, for checks that must
// go through every theme and look without a list of their own.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, '..', '..', 'overrides', 'chrome', 'browser', 'ui', 'color', 'loafer_themes.cc');

export const THEMES = [...fs.readFileSync(SOURCE, 'utf8').matchAll(/R"json\((.*?)\)json"/gs)].map(m => JSON.parse(m[1]));
// Every part's choices, Loafer's own first.
export const PARTS = (() => {
  const text = fs.readFileSync(SOURCE, 'utf8');
  const lists = Object.fromEntries([...text.matchAll(/^constexpr std::string_view (k\w+)\[\] = \{([^}]*)\};/gm)]
      .map(m => [m[1], [...m[2].matchAll(/"([^"]*)"/g)].map(x => x[1])]));
  return Object.fromEntries([...text.matchAll(/^    \{"(\w+)", (k\w+)\},/gm)].map(m => [m[1], lists[m[2]]]));
})();
export const themeById = id => THEMES.find(t => t.id === id);
export const LOOKS = THEMES.flatMap(theme => theme.looks.map(look => ({theme, look})));
