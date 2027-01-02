#!/usr/bin/env python3
"""Generate the sidebar's space icon set from Lucide (LOAF-74).

  ./scripts/gen-space-icons.py <path to an unpacked lucide-static package>

Get the package with `npm pack lucide-static` and untar it; the argument is the
resulting `package/` directory. Writes, under the sidebar's resources:

  space_icons.ts   the icons below as element specs, in picker order, and
                   the few the sidebar draws itself (UI_ICONS)
  lucide_icons.ts  each WebUI page's own icons (PAGE_ICONS), in its resources,
                   with LICENSE.lucide beside them
  scripts/lib/devtools-panel-icons.json
                   DevTools' panel menu's (DEVTOOLS_ICONS), with the licence,
                   for gen-devtools.py
  overrides/chrome/browser/ui/loafer/shell/lucide_icons.h
                   the icons native code draws or puts into a page
                   (NATIVE_ICONS), as SVG path strings, each shape one path
  LICENSE.lucide   Lucide's licence (ISC, plus MIT for the icons it took from
                   Feather), which the ISC terms require to travel with them

Element specs rather than SVG markup: the sidebar is a WebUI page under Trusted
Types, so it cannot parse markup through innerHTML; it builds each icon with
createElementNS from these. Re-run to change the set; do not edit the output.
"""
import json
import pathlib
import sys
import xml.etree.ElementTree as ET

# Picker order. Names are Lucide's; a space stores "icon:<name>", so a name
# that is dropped here leaves spaces using it with the plain dot.
ICONS = [
    'house', 'briefcase', 'book-open', 'graduation-cap',
    'code', 'terminal', 'flask-conical', 'rocket',
    'palette', 'pen-tool', 'camera', 'music', 'headphones', 'film', 'gamepad-2',
    'dumbbell', 'heart', 'star', 'sparkles',
    'sun', 'moon', 'leaf', 'tree-pine', 'flame', 'zap',
    'coffee', 'utensils', 'shopping-bag', 'wallet',
    'plane', 'map', 'globe',
    'newspaper', 'mail', 'message-circle', 'users', 'calendar', 'bookmark',
    'puzzle', 'shield',
]

# Icons the sidebar draws itself, not offered in the picker: folder rows
# show a closed or an open folder (LOAF-82), and a private window's space
# wears a mask (LOAF-140).
UI_ICONS = ['folder', 'folder-open', 'venetian-mask']

# Each WebUI page's own icons (LOAF-294): Lucide's, never drawn by hand
# (CONTRIBUTING.md, "Icons are Lucide's, first"). Written as lucide_icons.ts
# in the page's resources; the page names them, and fills
# <svg data-lucide="name"> in its HTML with fillLucide(). The maintainer's picks of
# 2026-10-18.
PAGE_ICONS = {
    'loafer_sidebar': [
        'ellipsis', 'panel-left', 'arrow-left', 'arrow-right', 'rotate-cw', 'x',
        'search', 'chevron-down', 'chevron-right', 'arrow-down', 'plus',
        'arrow-down-to-line', 'external-link', 'sparkles',
        'picture-in-picture-2', 'skip-back', 'pause', 'play', 'skip-forward',
        'minus', 'pin', 'lock', 'triangle-alert', 'sliders-horizontal',
        'rotate-ccw', 'folder', 'file', 'volume-2', 'volume-x',
        # The ⋯ menu's (LOAF-316), from the playground the maintainer picked C in.
        'app-window', 'venetian-mask', 'printer', 'zoom-in', 'maximize',
        'folder-plus', 'file-down', 'link', 'database', 'history',
        'bookmark', 'key-round', 'trash-2', 'wrench', 'activity', 'code',
        'settings', 'info', 'log-out',
        # "Update ready" (LOAF-498, the mockup the maintainer picked).
        'circle-arrow-up',
        # Back to a pin's page, in a theme with letters (LOAF-648), and a
        # finished download on its card (LOAF-666): the maintainer's picks.
        'undo-2', 'check',
        # The reader view (LOAF-600), the maintainer's pick.
        'book-open',
    ],
    'loafer_settings': [
        'palette', 'search', 'shield', 'gauge', 'arrow-down-to-line', 'keyboard',
        'power', 'puzzle', 'info', 'database', 'external-link', 'chevron-right',
        'chevron-up', 'chevron-down', 'chevron-left', 'globe', 'languages',
        'rotate-ccw', 'x', 'text-cursor-input', 'pencil',
        # Profiles (LOAF-301): its group.
        'users',
        # Making a theme (LOAF-592), and the sidebar its preview draws.
        'arrow-left', 'plus', 'file', 'triangle-alert', 'ellipsis',
        'panel-left', 'arrow-right', 'rotate-cw', 'lock', 'arrow-down',
        'sliders-horizontal', 'house', 'briefcase', 'leaf',
    ],
    'loafer_sitecontrols': [
        'lock', 'triangle-alert', 'chevron-right', 'video', 'mic', 'map-pin',
        'bell', 'app-window', 'volume-2', 'shield', 'cookie',
        'square-arrow-out-up-right', 'pin',
        # A name secure DNS couldn't find (LOAF-412, the approved mockup).
        'circle-alert',
    ],
    # @history's "All history" row (LOAF-312): the sheet's own icon for it.
    # And @settings' groups (LOAF-315): the Settings window's own picks.
    'loafer_commandbar': [
        'external-link', 'palette', 'search', 'languages', 'shield', 'globe',
        'text-cursor-input', 'gauge', 'arrow-down-to-line', 'keyboard', 'power',
        'puzzle', 'database', 'info',
        # Its "Picture in picture" command (LOAF-390), as the toggle's icon.
        'picture-in-picture-2',
        # "Screenshot" and "Full page screenshot" (LOAF-395, the maintainer's pick).
        'scan', 'scan-text',
        # "Reader view" (LOAF-600), the search bar's.
        'book-open',
        # "New small window" (LOAF-504), a link window's own.
        'app-window',
        # "Check for updates" and "Restart to update" (LOAF-498), the
        # sidebar card's.
        'circle-arrow-up',
        # "Report a problem" (LOAF-518, the maintainer's pick).
        'message-square-warning',
        # The quick start's "Moving in" (LOAF-527): the default browser's
        # row, done, passwords, and the file card.
        'link', 'check', 'lock', 'file',
        # What's new's rows into a feature's page (LOAF-558).
        'chevron-right',
    ],
    'loafer_history': [
        'x', 'external-link', 'search', 'chevron-down', 'chevron-up',
        'chevron-right', 'check', 'trash-2',
    ],
}

# DevTools' panel menu, docked in a Loafer window (LOAF-292): a panel's id to
# its icon, the maintainer's picks of 2026-10-18; '' for any panel not named here.
# gen-devtools.py builds them into DevTools' TabbedPane.ts.
DEVTOOLS_ICONS = {
    'elements': 'code', 'console': 'terminal', 'sources': 'file-code',
    'network': 'globe', 'timeline': 'activity', 'heap-profiler': 'memory-stick',
    'resources': 'app-window', 'security': 'shield', 'lighthouse': 'lighthouse',
    'chrome-recorder': 'circle-dot', '': 'panels-top-left',
}

# Icons native code draws or puts into a page (LOAF-389's "Bring it back" pill,
# Loafer's element in the page): each as SVG path strings, every shape turned
# into a path -- what SkParsePath and an SVG <path>'s d both read.
NATIVE_ICONS = ['picture-in-picture', 'picture-in-picture-2',
                # The tracker warning page's (LOAF-421, the mockup the
                # maintainer approved).
                'shield-alert',
                # A link window's bar (LOAF-504, mockup A): back, forward, and
                # the "Open in <space>" chip's arrow -- the sidebar's own.
                'arrow-left', 'arrow-right', 'chevron-down',
                # The message that an extension was switched off (LOAF-675),
                # as its row in Settings.
                'triangle-alert',
                # The reader view's way back (LOAF-600), as Settings' own x.
                'x']
# The drawing attributes Lucide puts on <svg> (stroke, 24px box) are the same
# for every icon and live in sidebar.css; only the shapes are kept.
SHAPES = {'path', 'circle', 'line', 'rect', 'polyline', 'polygon', 'ellipse'}
NS = '{http://www.w3.org/2000/svg}'

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'overrides/chrome/browser/resources/loafer_sidebar'
# The command bar's page draws them too: the quick start's first step picks
# the first space's icon from the same set (LOAF-181). The same file, copied.
ALSO = [ROOT / 'overrides/chrome/browser/resources/loafer_commandbar']
# Native views' (LOAF-389), a header beside shell_prefs.h.
NATIVE_OUT = ROOT / 'overrides/chrome/browser/ui/loafer/shell/lucide_icons.h'
# And DevTools' (gen-devtools.py reads it), with Lucide's licence beside it.
DEVTOOLS_OUT = ROOT / 'scripts/lib/devtools-panel-icons.json'


def shapes(svg_file: pathlib.Path) -> list:
    root = ET.parse(svg_file).getroot()
    out = []
    for el in root:
        tag = el.tag.removeprefix(NS)
        if tag not in SHAPES:
            sys.exit(f'{svg_file.name}: unexpected <{tag}>; extend SHAPES and sidebar.ts if it is real')
        out.append([tag, dict(el.attrib)])
    if not out:
        sys.exit(f'{svg_file.name}: no shapes')
    return out


def as_path(tag: str, a: dict) -> str:
    """One shape as an SVG path string: an SVG <path>'s d, as SkParsePath reads."""
    f = lambda k, d='0': float(a.get(k, d))
    n = lambda v: f'{v:g}'
    if tag == 'path':
        return a['d']
    if tag == 'line':
        return f'M{n(f("x1"))} {n(f("y1"))}L{n(f("x2"))} {n(f("y2"))}'
    if tag in ('polyline', 'polygon'):
        pts = a['points'].replace(',', ' ').split()
        d = 'M' + ' '.join(pts[:2]) + ''.join(f'L{pts[i]} {pts[i + 1]}' for i in range(2, len(pts), 2))
        return d + ('Z' if tag == 'polygon' else '')
    if tag == 'circle':
        cx, cy, r = f('cx'), f('cy'), f('r')
        return f'M{n(cx - r)} {n(cy)}a{n(r)} {n(r)} 0 1 0 {n(2 * r)} 0a{n(r)} {n(r)} 0 1 0 {n(-2 * r)} 0Z'
    if tag == 'rect':
        x, y, w, h = f('x'), f('y'), f('width'), f('height')
        rx = min(f('rx', a.get('ry', '0')), w / 2, h / 2)
        if not rx:
            return f'M{n(x)} {n(y)}h{n(w)}v{n(h)}h{n(-w)}Z'
        return (f'M{n(x + rx)} {n(y)}h{n(w - 2 * rx)}a{n(rx)} {n(rx)} 0 0 1 {n(rx)} {n(rx)}'
                f'v{n(h - 2 * rx)}a{n(rx)} {n(rx)} 0 0 1 {n(-rx)} {n(rx)}h{n(-(w - 2 * rx))}'
                f'a{n(rx)} {n(rx)} 0 0 1 {n(-rx)} {n(-rx)}v{n(-(h - 2 * rx))}a{n(rx)} {n(rx)} 0 0 1 {n(rx)} {n(-rx)}Z')
    sys.exit(f'{tag}: no path form for it; extend as_path')


def native_icons(pkg: pathlib.Path, version: str) -> None:
    ident = lambda name: 'k' + ''.join(p.capitalize() for p in name.split('-'))
    rows = []
    for name in NATIVE_ICONS:
        paths = ',\n    '.join(json.dumps(as_path(t, a)) for t, a in shapes(pkg / 'icons' / f'{name}.svg'))
        rows.append(f'// {name}\ninline constexpr const char* {ident(name)}[] = {{\n    {paths},\n}};')
    guard = 'CHROME_BROWSER_UI_LOAFER_SHELL_LUCIDE_ICONS_H_'
    NATIVE_OUT.write_text(
        f'// Generated by scripts/gen-space-icons.py from lucide-static {version}\n'
        '// (https://lucide.dev; ISC, see LICENSE.lucide in the sidebar\'s resources).\n'
        '// Do not edit by hand: add a name to NATIVE_ICONS there and re-run.\n'
        '//\n'
        '// Each icon is SVG path strings in Lucide\'s 24 px box, one per shape: an\n'
        '// SVG <path>\'s d, or SkParsePath::FromSVGString\'s input. Drawn stroked,\n'
        '// 2 px at 24, round caps and joins, as Lucide draws them.\n'
        f'#ifndef {guard}\n#define {guard}\n\nnamespace loafer::lucide {{\n\n'
        + '\n\n'.join(rows) +
        f'\n\n}}  // namespace loafer::lucide\n\n#endif  // {guard}\n')


def page_icons(pkg: pathlib.Path, version: str, out: pathlib.Path, names: list) -> None:
    rows = ',\n'.join(f'  {json.dumps(n)}: {json.dumps(shapes(pkg / "icons" / f"{n}.svg"), separators=(",", ": "))}'
                       for n in names)
    (out / 'lucide_icons.ts').write_text(
        f'// Generated by scripts/gen-space-icons.py from lucide-static {version}\n'
        '// (https://lucide.dev; ISC, see LICENSE.lucide). Do not edit by hand:\n'
        '// add a name to PAGE_ICONS there and re-run (CONTRIBUTING.md,\n'
        '// "Icons are Lucide\'s, first").\n'
        '\n'
        'export type LucideShape = [string, Record<string, string>];\n'
        '\n'
        'export const LUCIDE: Readonly<Record<string, LucideShape[]>> = {\n'
        f'{rows},\n'
        '};\n'
        '\n'
        'const SVG_NS = \'http://www.w3.org/2000/svg\';\n'
        '\n'
        '// Draws |name| into |svg|, replacing what it held. WebUI\'s Trusted Types\n'
        '// rule out innerHTML, so node by node.\n'
        'export function drawLucide(svg: SVGSVGElement, name: string): void {\n'
        '  svg.replaceChildren();\n'
        '  for (const [tag, attrs] of LUCIDE[name] ?? []) {\n'
        '    const el = document.createElementNS(SVG_NS, tag);\n'
        '    for (const [k, v] of Object.entries(attrs)) {\n'
        '      el.setAttribute(k, v);\n'
        '    }\n'
        '    svg.appendChild(el);\n'
        '  }\n'
        '}\n'
        '\n'
        '// A 24px line icon, class |cls|.\n'
        'export function lucideIcon(name: string, cls = \'ic\'): SVGSVGElement {\n'
        '  const svg = document.createElementNS(SVG_NS, \'svg\');\n'
        '  svg.setAttribute(\'class\', cls);\n'
        '  svg.setAttribute(\'viewBox\', \'0 0 24 24\');\n'
        '  svg.setAttribute(\'aria-hidden\', \'true\');\n'
        '  drawLucide(svg, name);\n'
        '  return svg;\n'
        '}\n'
        '\n'
        '// Fills every <svg data-lucide="name"> under |root|, templates\' content\n'
        '// too: the page\'s HTML names its icons rather than drawing them.\n'
        'export function fillLucide(root: ParentNode): void {\n'
        '  for (const svg of root.querySelectorAll<SVGSVGElement>(\'svg[data-lucide]\')) {\n'
        '    drawLucide(svg, svg.dataset[\'lucide\']!);\n'
        '  }\n'
        '  for (const t of root.querySelectorAll(\'template\')) {\n'
        '    fillLucide(t.content);\n'
        '  }\n'
        '}\n')
    (out / 'LICENSE.lucide').write_text((pkg / 'LICENSE').read_text())


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    pkg = pathlib.Path(sys.argv[1])
    version = json.loads((pkg / 'package.json').read_text())['version']
    icons = [[name, shapes(pkg / 'icons' / f'{name}.svg')] for name in ICONS]
    ui = [[name, shapes(pkg / 'icons' / f'{name}.svg')] for name in UI_ICONS]
    fmt = lambda items: ',\n'.join(f'  [{json.dumps(n)}, {json.dumps(s, separators=(",", ": "))}]'
                                     for n, s in items)
    body = fmt(icons)
    text = (
        f'// Generated by scripts/gen-space-icons.py from lucide-static {version}\n'
        '// (https://lucide.dev; ISC, see LICENSE.lucide). Do not edit by hand.\n'
        '\n'
        'export type IconShape = [string, Record<string, string>];\n'
        '\n'
        '// [name, shapes], in picker order.\n'
        'export const SPACE_ICONS: ReadonlyArray<[string, IconShape[]]> = [\n'
        f'{body},\n'
        '];\n'
        '\n'
        '// The sidebar\'s own icons, not offered in the picker.\n'
        'export const UI_ICONS: ReadonlyArray<[string, IconShape[]]> = [\n'
        f'{fmt(ui)},\n'
        '];\n')
    for out in [OUT, *ALSO]:
        (out / 'space_icons.ts').write_text(text)
        (out / 'LICENSE.lucide').write_text((pkg / 'LICENSE').read_text())
    (OUT / 'LICENSE.lucide').write_text((pkg / 'LICENSE').read_text())
    for page, names in PAGE_ICONS.items():
        page_icons(pkg, version, ROOT / 'overrides/chrome/browser/resources' / page, names)
    devtools = {'generated': f'by scripts/gen-space-icons.py from lucide-static {version}; do not edit by hand',
                'license': (pkg / 'LICENSE').read_text(),
                'icons': {panel: {'name': name, 'shapes': shapes(pkg / 'icons' / f'{name}.svg')}
                          for panel, name in DEVTOOLS_ICONS.items()}}
    DEVTOOLS_OUT.write_text(json.dumps(devtools, indent=1) + '\n')
    native_icons(pkg, version)
    print(f'>> {len(icons)} icons from lucide-static {version} -> {OUT.relative_to(ROOT)}/space_icons.ts')


if __name__ == '__main__':
    main()
