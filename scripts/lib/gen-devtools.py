#!/usr/bin/env python3
"""Docked DevTools in Loafer's look (LOAF-292, the maintainer's pick B4d).

  gen-devtools.py <chromium work tree>

DevTools docked in a Loafer window sits on the window, as the sidebar does:
the page keeps its card, the margin beside it is the gap, DevTools' bar is on
the space's colour, and its panels are cards of the space's lighter shade --
the Elements panel's tree and Styles two of them. Its main panels' tabs are
one chip naming the open panel, which lists the others when pressed. The
colours themselves come from page_colors.cc's DevToolsCss() (LOAF-292's
step 1, through gen-webui-colors.py).

Everything in DevTools' own front end is inert by itself: each rule reads a
--loafer-dt-* variable, which only DevToolsCss() sets, and only for DevTools
docked in a Loafer window. Undocked DevTools, in a window of its own, keeps
Chromium's look.

  - devtools_ui_controller.cc: DevTools' page is see-through, so where its
    own surfaces are clear the window shows (as the sidebar's page is,
    loafer_sidebar_web_view.cc). Its CSS still paints them unless Loafer's
    variables say otherwise.
  - devtools_window.cc: docked or undocked, DevTools asks for its colours
    again, as they depend on it.
  - front_end (third_party/devtools-frontend/src, a checkout of its own --
    gen-layer.sh reads its pristine files from it):
      ui/legacy/rootView.css, inspectorCommon.css,
      panels/emulation/inspectedPagePlaceholder.css, deviceModeView.css:
        the surfaces behind everything clear (--loafer-dt-root); the main
        panel a card under the bar (--loafer-dt-gap, --loafer-dt-radius);
        the Elements panel's two parts cards of their own.
      ui/legacy/splitWidget.css: no line where DevTools meets the page, and
        the gaps of the Elements split and the drawer's.
      ui/legacy/tabbedPane.css, TabbedPane.ts: the main bar on the window,
        the chip (--loafer-dt-chip), its list.
      ui/components/icon_button/iconButton.css: the counters' buttons clear
        inside their pills.
      ui/legacy/statusBar.css: the status bar along the bottom on the window,
        and gone while it holds nothing.
      panels/emulation/AdvancedApp.ts, panels/elements/ElementsPanel.ts,
      ui/legacy/InspectorView.ts: a class on the three split widgets those
        rules are for.

The gap itself -- the page giving up the margin on DevTools' side -- is in
contents_container_view.cc, whose generator is gen-split-view.py.

Every edit is anchored on the pristine text; a missing anchor is an error.
"""
import json
import pathlib
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def append(path, text, what):
    src = open(path, encoding="utf-8").read()
    head = text.strip().splitlines()[0]
    if head in src:
        sys.exit("error: %s already holds %s" % (path, what))
    open(path, "w", encoding="utf-8").write(src.rstrip("\n") + "\n" + text)
    print("   %s: done" % what)


def panel_icons_ts():
    """DevTools' panel menu's icons, Lucide's, from devtools-panel-icons.json
    (scripts/gen-space-icons.py writes it from the lucide-static package), as
    TypeScript: each panel's shapes, and loaferShape() drawing one in Lit."""
    data = json.loads((pathlib.Path(__file__).parent / "devtools-panel-icons.json").read_text())
    copyright = next(l for l in data["license"].splitlines() if l.startswith("Copyright"))
    rows = "\n".join(
        "  %s: %s,  // %s" % (json.dumps(panel), json.dumps(icon["shapes"], separators=(",", ": ")), icon["name"])
        for panel, icon in data["icons"].items())
    return (
        "// Lucide's icons (https://lucide.dev), generated %s.\n"
        "// %s; ISC licence, as LICENSE.lucide beside Loafer's sidebar.\n"
        "// '' is any panel not named.\n"
        "type LoaferShape = [string, Record<string, string>];\n"
        "const LOAFER_PANEL_ICONS: Record<string, LoaferShape[]> = {\n%s\n};\n"
        "const loaferShape = ([tag, a]: LoaferShape) => {\n"
        "  switch (tag) {\n"
        "    case 'circle':\n"
        "      return svg`<circle cx=${a.cx} cy=${a.cy} r=${a.r}></circle>`;\n"
        "    case 'ellipse':\n"
        "      return svg`<ellipse cx=${a.cx} cy=${a.cy} rx=${a.rx} ry=${a.ry}></ellipse>`;\n"
        "    case 'rect':\n"
        "      return svg`<rect x=${a.x ?? '0'} y=${a.y ?? '0'} width=${a.width} height=${a.height}\n"
        "          rx=${a.rx ?? '0'} ry=${a.ry ?? a.rx ?? '0'}></rect>`;\n"
        "    case 'line':\n"
        "      return svg`<line x1=${a.x1} y1=${a.y1} x2=${a.x2} y2=${a.y2}></line>`;\n"
        "    default:\n"
        "      return svg`<path d=${a.d}></path>`;\n"
        "  }\n"
        "};" % (data["generated"].removeprefix("by "), copyright, rows))


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-devtools.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. DevTools' page see-through.
    ctl = root + "/chrome/browser/devtools/devtools_ui_controller.cc"
    edit(ctl,
         '#include "ui/views/focus/external_focus_tracker.h"\n',
         '#include "content/public/browser/render_widget_host_view.h"\n'
         '#include "content/public/browser/web_contents.h"\n'
         '#include "ui/views/controls/webview/web_contents_set_background_color.h"\n'
         '#include "ui/views/focus/external_focus_tracker.h"\n',
         "devtools_ui_controller.cc: includes")
    edit(ctl,
         "    devtools_web_view->SetWebContents(devtools);\n",
         "    // Loafer (LOAF-292): DevTools' page see-through, so the window shows\n"
         "    // where its own surfaces are clear -- which they are only docked in a\n"
         "    // Loafer window (page_colors.cc's DevToolsCss). Before attaching: the\n"
         "    // web view reads it then.\n"
         "    if (devtools) {\n"
         "      views::WebContentsSetBackgroundColor::CreateForWebContentsWithColor(\n"
         "          devtools, SK_ColorTRANSPARENT);\n"
         "      devtools->SetPageBaseBackgroundColor(SK_ColorTRANSPARENT);\n"
         "      if (content::RenderWidgetHostView* view =\n"
         "              devtools->GetRenderWidgetHostView()) {\n"
         "        view->SetBackgroundColor(SK_ColorTRANSPARENT);\n"
         "      }\n"
         "    }\n"
         "    devtools_web_view->SetWebContents(devtools);\n",
         "devtools_ui_controller.cc: see-through")

    fe = root + "/third_party/devtools-frontend/src/front_end/"

    # 2. The surfaces behind everything.
    edit(fe + "ui/legacy/rootView.css",
         ".root-view {\n  background-color: var(--sys-color-cdt-base-container);\n",
         ".root-view {\n"
         "  /* Loafer (LOAF-292): clear, docked in Loafer's window. */\n"
         "  background-color: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n",
         "rootView.css: the root")
    common = fe + "ui/legacy/inspectorCommon.css"
    edit(common,
         "  color: var(--sys-color-on-surface);\n"
         "  background: var(--sys-color-cdt-base-container);\n"
         "}\n",
         "  color: var(--sys-color-on-surface);\n"
         "  /* Loafer (LOAF-292): clear, docked in Loafer's window. */\n"
         "  background: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n"
         "}\n",
         "inspectorCommon.css: the body")
    edit(fe + "panels/emulation/inspectedPagePlaceholder.css",
         ":host {\n  background-color: var(--sys-color-cdt-base-container);\n}\n",
         ":host {\n"
         "  /* Loafer (LOAF-292): the page's place, and the gap beside it, clear. */\n"
         "  background-color: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n"
         "}\n",
         "inspectedPagePlaceholder.css: the page's place")
    edit(fe + "panels/emulation/deviceModeView.css",
         ":host {\n  overflow: hidden;\n  align-items: stretch;\n  flex: auto;\n"
         "  background-color: var(--app-color-toolbar-background);\n",
         ":host {\n  overflow: hidden;\n  align-items: stretch;\n  flex: auto;\n"
         "  /* Loafer (LOAF-292): clear around the page's place. */\n"
         "  background-color: var(--loafer-dt-root, var(--app-color-toolbar-background));\n",
         "deviceModeView.css: behind the page")

    # 3. The panels as cards.
    append(common,
           "\n"
           "/* Loafer (LOAF-292): docked in Loafer's window, the open panel is a card\n"
           "   under the bar, which sits on the window; the Elements panel's tree and\n"
           "   Styles are two. Inert unless Loafer sets these variables. */\n"
           ".main-tabbed-pane > .view-container.overflow-auto {\n"
           "  background-color: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n"
           "}\n"
           "\n"
           ".main-tabbed-pane > .view-container > .panel {\n"
           "  top: var(--loafer-dt-gap, 0);\n"
           "  border-radius: var(--loafer-dt-radius, 0);\n"
           "}\n"
           "\n"
           ".main-tabbed-pane > .view-container > .panel:has(> .loafer-elements-split) {\n"
           "  background-color: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n"
           "}\n"
           "\n"
           ".loafer-elements-split > * {\n"
           "  background-color: var(--sys-color-cdt-base-container);\n"
           "  border-radius: var(--loafer-dt-radius, 0);\n"
           "  overflow: hidden;\n"
           "}\n",
           "inspectorCommon.css: the cards")
    append(fe + "ui/legacy/splitWidget.css",
           "\n"
           "/* Loafer (LOAF-292): docked in Loafer's window, no line where DevTools\n"
           "   meets the page -- the window's margin is between them -- and the\n"
           "   Elements panel's tree and Styles a gap apart, each a card, as the\n"
           "   drawer (the Console under the panels) is from them. */\n"
           ":host(.loafer-root-split) .shadow-split-widget > .shadow-split-widget-sidebar:not(.maximized) {\n"
           "  border-color: var(--loafer-dt-split-line, var(--sys-color-divider));\n"
           "}\n"
           "\n"
           ":host(.loafer-elements-split) .shadow-split-widget > .shadow-split-widget-sidebar:not(.maximized),\n"
           ":host(.loafer-drawer-split) .shadow-split-widget > .shadow-split-widget-sidebar:not(.maximized) {\n"
           "  border-color: var(--loafer-dt-split-line, var(--sys-color-divider));\n"
           "}\n"
           "\n"
           ":host(.loafer-elements-split) .shadow-split-widget.vbox > .shadow-split-widget-sidebar:not(.maximized),\n"
           ":host(.loafer-drawer-split) .shadow-split-widget.vbox > .shadow-split-widget-sidebar:not(.maximized) {\n"
           "  margin-top: var(--loafer-dt-gap, 0);\n"
           "}\n"
           "\n"
           ":host(.loafer-elements-split) .shadow-split-widget.hbox > .shadow-split-widget-sidebar:not(.maximized),\n"
           ":host(.loafer-drawer-split) .shadow-split-widget.hbox > .shadow-split-widget-sidebar:not(.maximized) {\n"
           "  margin-left: var(--loafer-dt-gap, 0);\n"
           "}\n"
           "\n"
           ":host(.loafer-drawer-split) .shadow-split-widget > .shadow-split-widget-sidebar:not(.maximized) {\n"
           "  border-radius: var(--loafer-dt-radius, 0);\n"
           "  overflow: hidden;\n"
           "}\n"
           + r"""
/* Loafer (LOAF-292): the gap between two cards is the handle that resizes
   them, all of it (2026-10-17: only its bottom line could be dragged).
   SplitWidget centres its 6 px handle on the sidebar's edge, which the gap's
   margin sits above; here the handle is the gap, its edge on the sidebar's.
   Hovered or held, a pill in the middle, as split view's grip. */
@container style(--loafer-dt-chip: 1) {
  :host(.loafer-elements-split) .shadow-split-widget > .shadow-split-widget-resizer,
  :host(.loafer-drawer-split) .shadow-split-widget > .shadow-split-widget-resizer {
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0 !important;
  }

  :host(.loafer-elements-split) .shadow-split-widget.vbox > .shadow-split-widget-resizer,
  :host(.loafer-drawer-split) .shadow-split-widget.vbox > .shadow-split-widget-resizer {
    height: var(--loafer-dt-gap);
  }

  :host(.loafer-elements-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer,
  :host(.loafer-drawer-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer {
    width: var(--loafer-dt-gap);
  }

  :host(.loafer-elements-split) .shadow-split-widget > .shadow-split-widget-resizer::after,
  :host(.loafer-drawer-split) .shadow-split-widget > .shadow-split-widget-resizer::after {
    content: '';
    width: 48px;
    height: 4px;
    border-radius: 2px;
    background-color: var(--loafer-dt-chip-bg);
    opacity: 0%;
    transition: opacity 120ms;
  }

  :host(.loafer-elements-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer::after,
  :host(.loafer-drawer-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer::after {
    width: 4px;
    height: 48px;
  }

  :host(.loafer-elements-split) .shadow-split-widget > .shadow-split-widget-resizer:is(:hover, :active)::after,
  :host(.loafer-drawer-split) .shadow-split-widget > .shadow-split-widget-resizer:is(:hover, :active)::after {
    opacity: 100%;
  }

  /* And the window's margin between the page and DevTools, which is DevTools'
     own (the page's card gives it up, contents_container_view.cc): the same
     handle and pill, the margin's width (2026-10-18). */
  :host(.loafer-root-split) .shadow-split-widget > .shadow-split-widget-resizer {
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0 !important;
    /* DevTools nudges this one 2 px into itself, inline. */
    transform: none !important;
  }

  :host(.loafer-root-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer {
    width: var(--loafer-dt-margin);
  }

  :host(.loafer-root-split) .shadow-split-widget.vbox > .shadow-split-widget-resizer {
    height: var(--loafer-dt-margin);
  }

  :host(.loafer-root-split) .shadow-split-widget > .shadow-split-widget-resizer::after {
    content: '';
    width: 48px;
    height: 4px;
    border-radius: 2px;
    background-color: var(--loafer-dt-chip-bg);
    opacity: 0%;
    transition: opacity 120ms;
  }

  :host(.loafer-root-split) .shadow-split-widget.hbox > .shadow-split-widget-resizer::after {
    width: 4px;
    height: 48px;
  }

  :host(.loafer-root-split) .shadow-split-widget > .shadow-split-widget-resizer:is(:hover, :active)::after {
    opacity: 100%;
  }
}
""",
           "splitWidget.css: the line, the gap and its handle")
    edit(fe + "panels/emulation/AdvancedApp.ts",
         "    this.rootSplitWidget.show(rootView.element);\n",
         "    this.rootSplitWidget.show(rootView.element);\n"
         "    // Loafer (LOAF-292): its line where DevTools meets the page goes,\n"
         "    // docked in Loafer's window (splitWidget.css).\n"
         "    this.rootSplitWidget.element.classList.add('loafer-root-split');\n",
         "AdvancedApp.ts: the root split's class")
    # Device mode, D1 (LOAF-295): its toolbar and the size presets one card,
    # the presets chips; the emulated screen a card with a shadow, its resize
    # handles split view's pill. The window's margin on DevTools' side kept
    # free, whichever side that is (AdvancedApp.ts says).
    edit(fe + "panels/emulation/AdvancedApp.ts",
         "    this.rootSplitWidget.setVertical(\n"
         "        dockSide === UI.DockController.DockState.RIGHT || dockSide === UI.DockController.DockState.LEFT);\n",
         "    // Loafer (LOAF-295): the side the window's margin between the page and\n"
         "    // DevTools is on, for device mode's frame (deviceModeView.css).\n"
         "    const loaferMargin = 'var(--loafer-dt-margin, 0px)';\n"
         "    document.documentElement.style.setProperty(\n"
         "        '--loafer-dt-page-inset',\n"
         "        dockSide === UI.DockController.DockState.RIGHT  ? `0 ${loaferMargin} 0 0` :\n"
         "            dockSide === UI.DockController.DockState.LEFT ? `0 0 0 ${loaferMargin}` :\n"
         "            dockSide === UI.DockController.DockState.BOTTOM ? `0 0 ${loaferMargin} 0` :\n"
         "                                                              '0');\n"
         "    this.rootSplitWidget.setVertical(\n"
         "        dockSide === UI.DockController.DockState.RIGHT || dockSide === UI.DockController.DockState.LEFT);\n",
         "AdvancedApp.ts: the margin's side, for device mode")
    append(fe + "panels/emulation/deviceModeView.css", r"""
/* Loafer (LOAF-295, the maintainer's D1): device mode docked in Loafer's
   window. Its toolbar and the size presets one card, the presets chips rather
   than a ruler of bars; the emulated screen a card with a shadow on the window,
   its resize handles split view's pill, shown on hover. The window's margin on
   DevTools' side kept free (--loafer-dt-page-inset, AdvancedApp.ts). Inert
   unless Loafer sets its variables. */
@container style(--loafer-dt-chip: 1) {
  :host {
    box-sizing: border-box;
    padding: var(--loafer-dt-page-inset, 0);
  }

  .device-mode-toolbar {
    min-height: 40px;
    align-items: center;
    border-bottom: 0;
    border-radius: var(--loafer-dt-radius) var(--loafer-dt-radius) 0 0;
    background-color: var(--sys-color-cdt-base-container);
  }

  .device-mode-size-input {
    height: 24px;
    max-height: none;
    border: 0;
    border-radius: 7px;
    background-color: var(--loafer-dt-pill);
    color: var(--sys-color-on-surface);
  }

  .device-mode-presets-container {
    flex: none;
    margin-bottom: var(--loafer-dt-gap);
  }

  /* Small to large on one row (the bars come largest first), scrolling
     when DevTools leaves too little room. */
  .device-mode-presets-container-inner {
    display: flex;
    flex-flow: row-reverse nowrap;
    justify-content: safe center;
    gap: 4px;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 0 8px 8px;
    border-bottom: 0;
    border-radius: 0 0 var(--loafer-dt-radius) var(--loafer-dt-radius);
    background-color: var(--sys-color-cdt-base-container);
  }

  .device-mode-preset-bar-outer {
    position: static;
    pointer-events: auto;
  }

  .device-mode-preset-bar {
    width: auto !important;
    margin: 0;
    padding: 3px 8px;
    border: 0;
    border-radius: 8px;
    background-color: var(--loafer-dt-pill);
    font-size: 11px;
  }

  .device-mode-preset-bar:hover {
    background-color: var(--loafer-dt-chip-bg);
  }

  .device-mode-preset-bar > span {
    visibility: visible;
  }

  .device-mode-content-clip .device-mode-screen-area {
    border-radius: var(--loafer-dt-radius);
    background-color: transparent;
    box-shadow: 0 10px 30px rgb(0 0 0 / 18%);
  }

  .device-mode-page-area {
    border-radius: var(--loafer-dt-radius);
    background-color: transparent;
  }

  .device-mode-resizer,
  .device-mode-resizer:hover,
  .device-mode-bottom-right-resizer {
    background-color: transparent;
  }

  .device-mode-right-resizer > div,
  .device-mode-left-resizer > div,
  .device-mode-bottom-resizer > div {
    content: normal;
    margin: 0;
    border-radius: 2px;
    background-color: var(--loafer-dt-chip-bg);
    opacity: 0%;
    transition: opacity 120ms;
  }

  .device-mode-right-resizer > div,
  .device-mode-left-resizer > div {
    width: 4px;
    height: 48px;
  }

  .device-mode-bottom-resizer > div {
    width: 48px;
    height: 4px;
  }

  .device-mode-resizer:is(:hover, :active) > div {
    opacity: 100%;
  }

  .device-mode-bottom-right-resizer > div,
  .device-mode-bottom-left-resizer > div {
    display: none;
  }
}
""", "deviceModeView.css: D1")

    edit(fe + "panels/elements/ElementsPanel.ts",
         "    this.splitWidget = new UI.SplitWidget.SplitWidget(true, true, 'elements-panel-split-view-state', 325, 325);\n",
         "    this.splitWidget = new UI.SplitWidget.SplitWidget(true, true, 'elements-panel-split-view-state', 325, 325);\n"
         "    // Loafer (LOAF-292): the tree and Styles as two cards, docked in\n"
         "    // Loafer's window (inspectorCommon.css, splitWidget.css).\n"
         "    this.splitWidget.element.classList.add('loafer-elements-split');\n",
         "ElementsPanel.ts: the split's class")
    edit(fe + "ui/legacy/InspectorView.ts",
         "    this.drawerSplitWidget.show(this.element);\n",
         "    this.drawerSplitWidget.show(this.element);\n"
         "    // Loafer (LOAF-292): the drawer a card of its own, a gap from the\n"
         "    // panels, docked in Loafer's window (splitWidget.css).\n"
         "    this.drawerSplitWidget.element.classList.add('loafer-drawer-split');\n",
         "InspectorView.ts: the drawer split's class")

    # Its colours asked for again when it docks or undocks: they depend on
    # it (DevToolsCss()), and nothing else tells it to -- undocked, it kept
    # the docked window's gap and chip in a window of its own.
    edit(root + "/chrome/browser/devtools/devtools_window.cc",
         "  } else if (!dock_requested && was_docked) {\n"
         "    UpdateBrowserWindow();\n"
         "  }\n"
         "#endif\n"
         "\n"
         "  Show(DevToolsToggleAction::Show());\n",
         "  } else if (!dock_requested && was_docked) {\n"
         "    UpdateBrowserWindow();\n"
         "  }\n"
         "#endif\n"
         "\n"
         "  Show(DevToolsToggleAction::Show());\n"
         "  // Loafer (LOAF-292): docked in a Loafer window DevTools takes its look,\n"
         "  // so its colours are asked for again, docked or not.\n"
         "  bindings_->CallClientMethod(\"DevToolsAPI\", \"colorThemeChanged\");\n",
         "devtools_window.cc: colours again on docking")

    # 4. The bar on the window, its tabs one chip -- CardsChip, the mockup
    #    the maintainer picked: the chip first, then the inspect and device
    #    buttons, the counters pills; pressed, the panels in a menu of the
    #    space's colours, each with its icon, the open one a pill.
    append(fe + "ui/legacy/tabbedPane.css", r"""
/* Loafer (LOAF-292): docked in Loafer's window, the main panels' bar on
   the window, and their tabs one chip naming the open panel; pressed, it
   lists them all (TabbedPane.ts). Inert unless Loafer sets these. */
:host(.main-tabbed-pane) .tabbed-pane-header {
  background-color: var(--loafer-dt-bar, var(--app-color-toolbar-background));
  border-bottom-color: var(--loafer-dt-bar-line, var(--sys-color-divider));
}

@container style(--loafer-dt-chip: 1) {
  :host(.main-tabbed-pane) .tabbed-pane-header {
    flex-basis: 34px;
    align-items: center;
  }

  :host(.main-tabbed-pane) .tabbed-pane-header-tab:not(.selected),
  :host(.main-tabbed-pane) .tabbed-pane-header-tabs-drop-down-container,
  :host(.main-tabbed-pane) .tabbed-pane-tab-slider,
  :host(.main-tabbed-pane) .tabbed-pane-left-toolbar > .toolbar-divider,
  :host(.main-tabbed-pane) .tabbed-pane-right-toolbar > .toolbar-divider {
    display: none;
  }

  /* The chip first, the left toolbar's buttons after it, the right one at
     the end. */
  :host(.main-tabbed-pane) .tabbed-pane-header-contents {
    order: -1;
    flex: none;
  }

  :host(.main-tabbed-pane) .tabbed-pane-header > .tabbed-pane-right-toolbar {
    margin-left: auto;
  }

  /* TabbedPane sizes its tabs inline from their measured widths, and with
     the others hidden it gives the chip none. */
  :host(.main-tabbed-pane) .tabbed-pane-header-tab.selected {
    width: auto !important;
    flex: none;
    height: 30px;
    margin: 0 4px 0 0;
    padding: 0 10px 0 12px;
    border-radius: 9px;
    background-color: var(--loafer-dt-chip-bg);
    box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
    color: var(--sys-color-on-surface);
    font-size: 12.5px;
    font-weight: 600;
  }

  :host(.main-tabbed-pane) .tabbed-pane-header-tab.selected .tabbed-pane-header-tab-title {
    font: inherit;
  }

  /* The chip names the panel; closing one isn't its job (Security and
     Recorder, which can be closed, showed their x in it). */
  :host(.main-tabbed-pane) .tabbed-pane-header-tab.selected .tabbed-pane-close-button {
    display: none;
  }

  /* A chevron, as the sidebar's menus have. */
  :host(.main-tabbed-pane) .tabbed-pane-header-tab.selected::after {
    content: '';
    width: 5px;
    height: 5px;
    margin: 0 1px 3px 8px;
    border-right: 1.8px solid currentcolor;
    border-bottom: 1.8px solid currentcolor;
    transform: rotate(45deg);
  }

  /* The error and issue counters, pills. */
  :host(.main-tabbed-pane) .status-buttons > icon-button,
  :host(.main-tabbed-pane) .status-buttons > devtools-issue-counter {
    display: inline-flex;
    align-items: center;
    height: 24px;
    margin-right: 4px;
    padding: 0 6px;
    border-radius: 12px;
    background-color: var(--loafer-dt-pill);
  }
}
""", "tabbedPane.css: the bar and the chip")
    # DevTools' status bar, along its bottom: on the window, and while it holds
    # nothing -- as it does unless a view asks for room there -- not there at
    # all, so the panel's card ends where the page's does.
    edit(fe + "ui/legacy/statusBar.css",
         "    border-top: var(--sys-size-1) solid var(--sys-color-divider);\n"
         "    background: var(--sys-color-cdt-base-container);\n"
         "  }\n",
         "    border-top: var(--sys-size-1) solid var(--loafer-dt-split-line, var(--sys-color-divider));\n"
         "    background: var(--loafer-dt-root, var(--sys-color-cdt-base-container));\n"
         "  }\n"
         "\n"
         "  /* Loafer (LOAF-292): docked in Loafer's window, on the window, and gone\n"
         "     while empty. */\n"
         "  @container style(--loafer-dt-chip: 1) {\n"
         "    .status-bar:empty {\n"
         "      display: none;\n"
         "    }\n"
         "  }\n",
         "statusBar.css: on the window, gone while empty")
    # The counters' own buttons inherit their background, the pill's: drawn
    # again inside it, a second square of the translucent white
    # (2026-10-18).
    append(fe + "ui/components/icon_button/iconButton.css", r"""
/* Loafer (LOAF-292): docked in Loafer's window the counter is a pill
   (tabbedPane.css); its button inside it clear, or the pill's translucent
   colour, inherited, painted a square of itself on top. */
@container style(--loafer-dt-chip: 1) {
  .icon-button,
  .icon-button.with-click-handler:hover {
    background-color: transparent;
  }
}
""", "iconButton.css: clear inside the counter's pill")
    tp = fe + "ui/legacy/TabbedPane.ts"
    edit(tp,
         "import {type LitTemplate, nothing, render} from '../../ui/lit/lit.js';\n",
         "import {html, type LitTemplate, nothing, render, svg} from '../../ui/lit/lit.js';\n",
         "TabbedPane.ts: Lit's html")
    edit(tp,
         "import {ContextMenu} from './ContextMenu.js';\n",
         "import {ContextMenu} from './ContextMenu.js';\n"
         "import {GlassPane, MarginBehavior, SizeBehavior} from './GlassPane.js';\n",
         "TabbedPane.ts: GlassPane")
    edit(tp, "export class TabbedPane extends ", r"""// Loafer (LOAF-292): the chip's menu, each panel with its icon, and the open
// one a pill. Its colours are Loafer's (page_colors.cc's DevToolsCss()): the
// space, its text, the chip's pill.
@@LOAFER_ICONS@@
const LOAFER_PANELS_CSS = `
  .loafer-panels {
    display: flex;
    flex-direction: column;
    min-width: 170px;
    padding: 5px;
    border-radius: 12px;
    background-color: var(--loafer-dt-menu);
    /* A gradient space: the gradient DevTools' page lies on, fixed to its
       view as that is, so the menu is the colour beside it wherever it opens
       -- one solid midpoint was wrong near the top (LOAF-300). None on a
       solid space. */
    background-image: var(--loafer-page-gradient, none);
    background-attachment: fixed;
    color: var(--sys-color-on-surface);
    box-shadow: 0 8px 24px rgb(0 0 0 / 22%),
        0 0 0 1px color-mix(in srgb, var(--sys-color-on-surface) 14%, transparent);
    font-size: 12.5px;
  }
  .loafer-panels button {
    display: flex;
    align-items: center;
    gap: 9px;
    height: 30px;
    padding: 0 12px 0 9px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    outline: none;
  }
  .loafer-panels button:hover,
  .loafer-panels button:focus-visible {
    background-color: var(--loafer-dt-pill);
  }
  .loafer-panels button.selected {
    background-color: var(--loafer-dt-chip-bg);
    box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
    font-weight: 600;
  }
  .loafer-panels svg {
    flex: none;
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentcolor;
    stroke-width: 1.5px;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* A fixed 1.5px line, as Loafer's own pages draw Lucide (LOAF-294). */
  .loafer-panels svg * {
    vector-effect: non-scaling-stroke;
  }
`;

export class TabbedPane extends """.replace("@@LOAFER_ICONS@@", panel_icons_ts()),
         "TabbedPane.ts: the chip's menu, its icons and look")
    edit(tp,
         "  get selectedTabId(): string|null {\n",
         r"""  /**
   * Loafer (LOAF-292): docked in Loafer's window, the main panels' tabs are
   * one chip naming the open panel (tabbedPane.css); pressed, it lists them
   * all, in a menu of the window's colours. Its own, not a context menu: a
   * native one has no icons, and the maintainer's mockup has them, the open panel a
   * pill rather than a check mark.
   */
  loaferChip(): boolean {
    return this.element.classList.contains('main-tabbed-pane') &&
        getComputedStyle(this.element).getPropertyValue('--loafer-dt-chip').trim() === '1';
  }

  #loaferPanels: GlassPane|null = null;
  #loaferChipPressedAt = 0;

  loaferShowPanels(anchor: HTMLElement): void {
    // A press on the chip while it's open shuts it: that press, outside the
    // menu, hid it a moment before this click.
    if (this.#loaferPanels || performance.now() - this.#loaferChipPressedAt < 500) {
      this.#loaferPanels?.hide();
      return;
    }
    const pane = new GlassPane();
    this.#loaferPanels = pane;
    pane.setSizeBehavior(SizeBehavior.MEASURE_CONTENT);
    pane.setMarginBehavior(MarginBehavior.NO_MARGIN);
    pane.setOutsideClickCallback(event => {
      if (event.composedPath().includes(anchor)) {
        this.#loaferChipPressedAt = performance.now();
      }
      pane.hide();
    });
    pane.setOnHideCallback(() => {
      this.#loaferPanels = null;
    });
    const pick = (id: string): void => {
      pane.hide();
      this.selectTab(id, true);
    };
    // clang-format off
    render(html`<style>${LOAFER_PANELS_CSS}</style>
      <div class="loafer-panels" role="menu">
        ${this.#tabs.map(tab => html`
          <button role="menuitem" class=${tab.id === this.selectedTabId ? 'selected' : ''}
              @click=${() => pick(tab.id)}>
            <svg viewBox="0 0 24 24" aria-hidden="true">${
              (LOAFER_PANEL_ICONS[tab.id] ?? LOAFER_PANEL_ICONS['']!).map(loaferShape)}</svg>
            <span>${tab.title}</span>
          </button>`)}
      </div>`, pane.contentElement);
    // clang-format on
    pane.contentElement.addEventListener('keydown', (event: KeyboardEvent) => {
      const items = [...pane.contentElement.querySelectorAll('button')];
      const root = pane.contentElement.getRootNode() as Document | ShadowRoot;
      const at = items.indexOf(root.activeElement as HTMLButtonElement);
      if (event.key === 'Escape') {
        pane.hide();
        anchor.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        items[(at + step + items.length) % items.length]?.focus();
      } else if ((event.key === 'Enter' || event.key === ' ') && at >= 0) {
        items[at].click();
      } else {
        return;
      }
      event.consume(true);
    });
    const container = GlassPane.container(anchor.ownerDocument).getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    pane.setContentPosition(box.left - container.left, box.bottom - container.top + 6);
    pane.show(anchor.ownerDocument);
    (pane.contentElement.querySelector('button.selected') as HTMLElement | null)?.focus();
  }

  get selectedTabId(): string|null {
""", "TabbedPane.ts: the chip's menu")
    edit(tp,
         "  private totalWidth(): number {\n"
         "    return this.headerContentsElement.getBoundingClientRect().width;\n",
         "  private totalWidth(): number {\n"
         "    // Loafer (LOAF-292): as the chip, the tabs sit in no more room than the\n"
         "    // chip takes (tabbedPane.css), which fits none of them: once another\n"
         "    // panel opened, the chip went. All fit; the others are hidden anyway.\n"
         "    if (this.loaferChip()) {\n"
         "      return Number.MAX_SAFE_INTEGER;\n"
         "    }\n"
         "    return this.headerContentsElement.getBoundingClientRect().width;\n",
         "TabbedPane.ts: every tab fits behind the chip")
    edit(tp,
         "  private tabClicked(event: MouseEvent): void {\n",
         "  private tabClicked(event: MouseEvent): void {\n"
         "    // Loafer (LOAF-292): the chip, pressed, lists the panels.\n"
         "    if (event.button === 0 && this.tabbedPane.loaferChip() &&\n"
         "        this.tabbedPane.selectedTabId === this.id) {\n"
         "      this.tabbedPane.loaferShowPanels(this.tabElement);\n"
         "      event.consume(true);\n"
         "      return;\n"
         "    }\n",
         "TabbedPane.ts: the chip pressed")


if __name__ == "__main__":
    main()
