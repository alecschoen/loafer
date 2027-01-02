#!/usr/bin/env python3
"""loafer://version in Loafer's look (LOAF-308; the maintainer's pick, "B, everything
shown", from the mockups).

  gen-version-page.py <chromium work tree>

A column with the logo, the version large, what it's built on as chips
and a "Copy all", beside the page's rows in three cards -- Build, This
computer, Variations -- in the space's colours (LOAF-303's colors.css).
Every row stays, in full: the command-line variations aren't cut short,
the variations source and seed type show even when empty, and the active
variations are tags that wrap.

Chromium's HTML -- one table, rows per platform -- is left as it is: the
page's script moves its rows into the cards once it has filled them
(loaferLayout), so every id Chromium fills stays where it looks.

  - about_version.ts: the full command-line variations; the source and
    seed rows always shown; the active variations as tags; the layout.
  - about_version.css: the look, under html:not(#z), on the colours
    gen-webui-colors.py gave the page.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


LAYOUT_TS = r"""
// Loafer (LOAF-308): Chromium's rows, filled, moved into Loafer's layout --
// a column with the logo, the version, what it's built on and "Copy all",
// beside the rows in three cards. Rows of other platforms join Build.
function loaferLayout() {
  const outer = getRequiredElement('outer');
  const inner = getRequiredElement<HTMLTableElement>('inner');
  const rows = Array.from(inner.rows);
  const rowOf = (id: string): HTMLTableRowElement|null =>
      document.getElementById(id)?.closest('tr') ?? null;
  const groups: Array<[string, Array<HTMLTableRowElement|null>]> = [
    ['Build', [rowOf('version'), rows[1] ?? null, rowOf('js_engine'),
               rowOf('sanitizer-section')]],
    ['This computer', [rowOf('os_type'), rowOf('useragent'),
                       rowOf('executable_path'), rowOf('profile_path'),
                       rowOf('command_line'), rowOf('linker-section')]],
    ['Variations', [rowOf('variations-source-section'),
                    rowOf('variations-seed-section'),
                    rowOf('variations-cmd-section'),
                    rowOf('variations-section')]],
  ];
  const details = document.createElement('div');
  details.id = 'loafer-details';
  const placed = new Set<HTMLTableRowElement>();
  const bodies: HTMLTableSectionElement[] = [];
  for (const [title, list] of groups) {
    const section = document.createElement('section');
    section.className = 'loafer-group';
    const heading = document.createElement('h2');
    heading.textContent = title;
    const card = document.createElement('table');
    card.className = 'loafer-card';
    const body = card.createTBody();
    for (const row of list) {
      if (row && !placed.has(row)) {
        body.append(row);
        placed.add(row);
      }
    }
    bodies.push(body);
    section.append(heading, card);
    details.append(section);
  }
  for (const row of rows) {
    if (!placed.has(row)) {
      bodies[0]!.append(row);
    }
  }
  inner.remove();
  // A row with fewer cells than its card's widest -- the copy buttons are a
  // third -- stretches its last one, so its divider runs the card's width.
  for (const body of bodies) {
    const width = Math.max(0, ...Array.from(body.rows, r => r.cells.length));
    for (const row of body.rows) {
      const last = row.cells[row.cells.length - 1];
      if (last && row.cells.length < width) {
        last.colSpan = width - row.cells.length + 1;
      }
    }
  }

  const side = document.createElement('aside');
  side.id = 'loafer-side';
  const strings = (keys: string[]) => keys.filter(k => loadTimeData.valueExists(k))
      .map(k => loadTimeData.getString(k).trim()).filter(s => s !== '');
  const big = document.createElement('div');
  big.id = 'loafer-version';
  big.textContent = strings(['version'])[0] ?? '';
  const chips = document.createElement('div');
  chips.id = 'loafer-chips';
  for (const text of strings(['official', 'version_modifier',
                              'version_processor_variation', 'os_type'])) {
    const chip = document.createElement('span');
    chip.className = 'loafer-chip';
    chip.textContent = text.replace(/^\((.*)\)$/, '$1');
    chips.append(chip);
  }
  const copyAll = document.createElement('button');
  copyAll.id = 'loafer-copy-all';
  copyAll.textContent = 'Copy all';
  copyAll.addEventListener('click', async () => {
    const lines: string[] = [];
    for (const row of details.querySelectorAll<HTMLTableRowElement>('tr')) {
      if (row.hidden || row.cells.length < 2) {
        continue;
      }
      lines.push(`${row.cells[0]!.innerText.trim()}: ` +
                 row.cells[1]!.innerText.trim().replace(/\s*\n\s*/g, ' '));
    }
    await navigator.clipboard.writeText(lines.join('\n'));
    announceCopy('copy_notice');
  });
  side.append(getRequiredElement('logo'), big, chips, copyAll,
              getRequiredElement('company'), getRequiredElement('copyright'));
  outer.append(side, details);
}
"""

CSS = """
/* Loafer (LOAF-308): Loafer's look -- a column with the version, the rows in
   cards -- on the space's colours (LOAF-303). */
html:not(#z) #outer {
  align-items: start;
  box-sizing: border-box;
  display: grid;
  gap: 28px;
  grid-template-columns: 250px minmax(0, 1fr);
  margin: 0 auto;
  max-width: 1080px;
  min-width: 0;
  padding: 36px 32px 48px;
  width: auto;
}

html:not(#z) #loafer-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  position: sticky;
  text-align: start;
  top: 24px;
}

html:not(#z) #loafer-side > * {
  text-align: start;
}

html:not(#z) #logo {
  float: none;
  margin: 0;
  width: auto;
}

html:not(#z) #logo img {
  height: auto;
  max-width: 150px;
}

html:not(#z) #loafer-version {
  font-size: 1.8rem;
  font-weight: 700;
  line-height: 1.15;
}

html:not(#z) #loafer-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

html:not(#z) .loafer-chip {
  background: var(--color-sys-base, #f1f3f4);
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 4px 10px;
}

html:not(#z) #loafer-copy-all {
  align-self: flex-start;
  background: color-mix(in srgb, var(--color-sys-on-surface, #202124) 14%, transparent);
  border: none;
  border-radius: 999px;
  color: inherit;
  cursor: pointer;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  padding: 7px 15px;
}

html:not(#z) #loafer-copy-all:hover {
  background: color-mix(in srgb, var(--color-sys-on-surface, #202124) 22%, transparent);
}

html:not(#z) .copy-button {
  background: none;
  border-radius: 6px;
  padding: 3px 5px;
}

html:not(#z) .copy-button:hover {
  background: color-mix(in srgb, var(--color-sys-on-surface, #202124) 12%, transparent);
}

html:not(#z) #company,
html:not(#z) #copyright {
  color: color-mix(in srgb, var(--color-sys-on-surface, #202124) 85%, transparent);
  font-size: 0.78rem;
  margin: 0;
}

html:not(#z) .loafer-group + .loafer-group {
  margin-top: 18px;
}

html:not(#z) .loafer-group h2 {
  color: color-mix(in srgb, var(--color-sys-on-surface, #202124) 85%, transparent);
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  margin: 0 0 6px;
  text-transform: uppercase;
}

html:not(#z) .loafer-card {
  background: var(--color-sys-base, #f1f3f4);
  border-collapse: separate;
  border-radius: 12px;
  border-spacing: 0;
  overflow: hidden;
  width: 100%;
}

html:not(#z) .loafer-card td {
  border-top: 1px solid var(--color-sys-divider, rgba(0, 0, 0, .12));
  padding: 9px 14px;
  vertical-align: top;
}

html:not(#z) .loafer-card tr:first-child td {
  border-top: none;
}

html:not(#z) .loafer-card td.label {
  color: color-mix(in srgb, var(--color-sys-on-surface, #202124) 85%, transparent);
  font-size: 0.85rem;
  font-weight: normal;
  width: 170px;
}

html:not(#z) .loafer-card td.label::after {
  content: none;
}

html:not(#z) .loafer-card td.version,
html:not(#z) .loafer-card td.version-wide {
  font-size: 0.8rem;
  max-width: none;
  overflow-wrap: anywhere;
}

html:not(#z) .loafer-variation {
  background: color-mix(in srgb, var(--color-sys-on-surface, #202124) 10%, transparent);
  border-radius: 6px;
  display: inline-block;
  font-size: 0.72rem;
  margin: 0 5px 5px 0;
  padding: 2px 6px;
}

@media (max-width: 760px) {
  html:not(#z) #outer {
    grid-template-columns: minmax(0, 1fr);
  }

  html:not(#z) #loafer-side {
    position: static;
  }
}
"""


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-version-page.py <chromium_src_root>")
    res = sys.argv[1] + "/components/webui/version/resources/"
    ts = res + "about_version.ts"

    # Every row in full: the command-line variations aren't cut short.
    edit(ts, "  const includeVariationsCmd = location.search.includes('show-variations-cmd');\n",
         "  // Loafer (LOAF-308): every row in full.\n"
         "  const includeVariationsCmd = true;\n",
         "about_version.ts: the full command-line variations", count=2)
    # The active variations as tags.
    edit(ts,
         "  for (const item of variationsList) {\n"
         "    getRequiredElement('variations-list')\n"
         "        .appendChild(document.createTextNode(item));\n"
         "    getRequiredElement('variations-list')\n"
         "        .appendChild(document.createElement('br'));\n"
         "  }\n",
         "  // Loafer (LOAF-308): each a tag, wrapping.\n"
         "  for (const item of variationsList) {\n"
         "    const tag = document.createElement('span');\n"
         "    tag.className = 'loafer-variation';\n"
         "    tag.textContent = item;\n"
         "    getRequiredElement('variations-list').appendChild(tag);\n"
         "  }\n",
         "about_version.ts: the variations as tags")
    # The source and seed rows always shown, "none" when empty.
    edit(ts,
         "  if (getRequiredElement('variations-source').textContent !== '') {\n"
         "    getRequiredElement('variations-source-section').hidden = false;\n"
         "  }\n"
         "\n"
         "  if (getRequiredElement('variations-seed').textContent !== '') {\n"
         "    getRequiredElement('variations-seed-section').hidden = false;\n"
         "  }\n",
         "  // Loafer (LOAF-308): always shown, \"none\" when empty.\n"
         "  for (const id of ['variations-source', 'variations-seed']) {\n"
         "    getRequiredElement(`${id}-section`).hidden = false;\n"
         "    if ((getRequiredElement(id).textContent ?? '').trim() === '') {\n"
         "      getRequiredElement(id).textContent = 'none';\n"
         "    }\n"
         "  }\n",
         "about_version.ts: source and seed always shown")
    # The layout, once the rows are filled in.
    edit(ts,
         "      .addEventListener('click', copyActiveVariationsToClipboard);\n"
         "}\n",
         "      .addEventListener('click', copyActiveVariationsToClipboard);\n"
         "  loaferLayout();\n"
         "}\n" + LAYOUT_TS,
         "about_version.ts: the layout")

    path = res + "about_version.css"
    src = open(path, encoding="utf-8").read()
    if "LOAF-308" in src:
        sys.exit("error: about_version.css already has LOAF-308's rules")
    open(path, "w", encoding="utf-8").write(src + CSS)
    print("   about_version.css: the look: done")


if __name__ == "__main__":
    main()
