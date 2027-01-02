#!/usr/bin/env python3
"""Print preview and the PDF viewer in the space's colours (LOAF-247, 3b).

  gen-pdf-print-colors.py <chromium work tree>

Chromium's WebUI pages already take the space's colours from
chrome://theme/colors.css (LOAF-253, gen-webui-colors.py): the page a shade
of the space, its text the sidebar's. Print preview and the PDF viewer don't
load that stylesheet, and draw in fixed colours: print preview a white page
on Google grey, the PDF viewer a dark grey toolbar over a dark grey well. So:

  - Print preview (chrome://print): loads colors.css. Its page, sidebar,
    header and button strip take the page's colour (--color-sys-surface),
    its preview area the lighter field (--color-sys-base). Everything else is
    cr_elements and Google greys, which colors.css already maps for a page in
    a space -- and as a WebUI page it takes the space's text's colour scheme.
  - The PDF viewer (the built-in extension's index.html): loads colors.css
    -- the extension may, and gets the tab's page colours -- and names what
    it uses as --loafer-pdf-*: the toolbar the page's colour, its text and
    icons the page's text, the side panel and the well behind the pages the
    lighter field. Its CSS takes those with its own colours as fallbacks, so
    print preview's embedded viewer (index_print.html, which defines none)
    is as it was. The well is the plugin's own background, passed as a
    number: getBackgroundColor() reads it from the page's computed colour.
    Print preview's own viewer (index_print.html) loads colors.css too, but
    is see-through, its plugin too: print preview's own rounded field shows
    round the paper (LOAF-255).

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


COLORS_CSS = '<link rel="stylesheet" href="chrome://theme/colors.css?sets=ui,chrome">\n'


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-pdf-print-colors.py <chromium_src_root>")
    root = sys.argv[1]
    res = root + "/chrome/browser/resources"

    # --- Print preview ---------------------------------------------------
    pp = res + "/print_preview"
    edit(pp + "/print_preview.html",
         '  <link rel="stylesheet" href="chrome://resources/css/md_colors.css">\n',
         '  <link rel="stylesheet" href="chrome://resources/css/md_colors.css">\n'
         '  <!-- Loafer (LOAF-247): the space\'s colours. -->\n  ' + COLORS_CSS,
         "print_preview.html: colors.css")
    edit(pp + "/print_preview.html",
         "    html {\n      background: white;\n",
         "    html {\n      background: var(--color-sys-surface, white);\n",
         "print_preview.html: the page")
    edit(pp + "/print_preview.html",
         "      html {\n        background: rgb(40, 41, 44);\n",
         "      html {\n        background: var(--color-sys-surface, rgb(40, 41, 44));\n",
         "print_preview.html: the page, dark")
    edit(pp + "/ui/print_preview_vars.css",
         "  --preview-area-background-color: var(--google-grey-300);\n",
         "  --preview-area-background-color: var(--color-sys-base, var(--google-grey-300));\n",
         "print_preview_vars.css: the preview area")
    edit(pp + "/ui/print_preview_vars.css",
         "    --preview-area-background-color: var(--google-grey-700);\n",
         "    --preview-area-background-color: var(--color-sys-base, var(--google-grey-700));\n",
         "print_preview_vars.css: the preview area, dark")
    edit(pp + "/ui/sidebar.css",
         ":host {\n  background-color: white;\n",
         ":host {\n  background-color: var(--color-sys-surface, white);\n",
         "sidebar.css: its background")
    edit(pp + "/ui/sidebar.css",
         "  :host {\n    background-color: rgba(255, 255, 255, .04);\n",
         "  :host {\n    background-color: var(--color-sys-surface, rgba(255, 255, 255, .04));\n",
         "sidebar.css: its background, dark")
    for name in ("header", "button_strip"):
        edit(pp + "/ui/%s.css" % name,
             "@media (prefers-color-scheme: light) {\n  :host {\n    background-color: white;\n",
             "@media (prefers-color-scheme: light) {\n  :host {\n"
             "    background-color: var(--color-sys-surface, white);\n",
             "%s.css: its background" % name)

    # --- The PDF viewer --------------------------------------------------
    pdf = res + "/pdf"
    edit(pdf + "/index.html",
         '  <link rel="stylesheet" href="index.css">\n  <style>\n',
         '  <link rel="stylesheet" href="index.css">\n'
         '  <!-- Loafer (LOAF-247): the space\'s colours, named for the viewer. -->\n  '
         + COLORS_CSS +
         '  <style>\n'
         '    html {\n'
         '      --loafer-pdf-bar: var(--color-sys-surface);\n'
         '      --loafer-pdf-on: var(--color-sys-on-surface);\n'
         '      --loafer-pdf-side: var(--color-sys-base);\n'
         '      --loafer-pdf-line: var(--color-sys-divider);\n'
         '      --loafer-pdf-active: var(--color-sys-tonal-container);\n'
         '      --loafer-pdf-select: color-mix(in srgb, var(--color-sys-surface) 65%, black);\n'
         '      /* LOAF-261: the dock and the thumbnails rail, tinted glass, and\n'
         '         the accent on them, end to end of the space -- one colour on a\n'
         '         solid space, the gradient\'s slice where each sits on a\n'
         '         gradient (colors.css, page_colors.cc). Painted fixed, so\n'
         '         position picks the colour. */\n'
         '      --loafer-pdf-glass: linear-gradient(165deg, var(--loafer-glass-from),\n'
         '          var(--loafer-glass-to));\n'
         '      --loafer-pdf-accent: linear-gradient(165deg, var(--loafer-accent-from),\n'
         '          var(--loafer-accent-to));\n'
         '      --loafer-pdf-on-accent: var(--loafer-on-accent);\n'
         '      /* The dock\'s pressed button and its number boxes: the accent\n'
         '         at 28%, a tint apart from the glass, not a hard colour. */\n'
         '      --loafer-pdf-soft: linear-gradient(165deg, var(--loafer-soft-from),\n'
         '          var(--loafer-soft-to));\n'
         '      --loafer-pdf-chip: var(--color-sys-state-header-hover);\n'
         '      /* The pages sit on the page itself (LOAF-261), not a well. */\n'
         '      background-color: var(--color-sys-surface);\n'
         '    }\n\n'
         '    /* Under the now see-through top, the page, not index.css\'s grey. */\n'
         '    body {\n'
         '      background-color: transparent;\n'
         '    }\n\n',
         "index.html: colors.css and the viewer's colours")
    edit(pdf + "/elements/shared_vars.css",
         "  --viewer-border-color: rgb(94, 94, 94);\n",
         "  --viewer-border-color: var(--loafer-pdf-line, rgb(94, 94, 94));\n",
         "shared_vars.css: borders")
    edit(pdf + "/elements/shared_vars.css",
         "  --viewer-pdf-toolbar-background-color: rgb(60, 60, 60);\n"
         "  --viewer-side-background-color: rgb(40, 41, 42);\n",
         "  --viewer-pdf-toolbar-background-color: var(--loafer-pdf-bar, rgb(60, 60, 60));\n"
         "  --viewer-side-background-color: var(--loafer-pdf-side, rgb(40, 41, 42));\n",
         "shared_vars.css: the toolbar and side panel")
    edit(pdf + "/pdf_viewer.css",
         "  --pdf-toolbar-text-color: rgb(241, 241, 241);\n",
         "  --pdf-toolbar-text-color: var(--loafer-pdf-on, rgb(241, 241, 241));\n",
         "pdf_viewer.css: the toolbar's text")
    edit(pdf + "/pdf_viewer.css",
         "  --active-button-bg: rgba(255, 255, 255, 0.24);\n",
         "  --active-button-bg: var(--loafer-pdf-active, rgba(255, 255, 255, 0.24));\n",
         "pdf_viewer.css: a pressed button")
    edit(pdf + "/elements/viewer_toolbar.css",
         "  background-color: var(--viewer-pdf-toolbar-background-color);\n  color: white;\n",
         "  background-color: var(--viewer-pdf-toolbar-background-color);\n"
         "  color: var(--loafer-pdf-on, white);\n",
         "viewer_toolbar.css: its text and icons")
    edit(pdf + "/elements/viewer_toolbar.css",
         ".vertical-separator {\n  background: rgba(255, 255, 255, 0.3);\n",
         ".vertical-separator {\n  background: var(--loafer-pdf-line, rgba(255, 255, 255, 0.3));\n",
         "viewer_toolbar.css: separators")
    edit(pdf + "/elements/viewer_page_selector.css",
         "  color: #fff;\n",
         "  color: var(--loafer-pdf-on, #fff);\n",
         "viewer_page_selector.css: the page count")
    edit(pdf + "/elements/viewer_page_selector.css",
         "input {\n  background: rgba(0, 0, 0, 0.5);\n  border: none;\n  color: white;\n",
         "input {\n"
         "  /* Loafer (LOAF-261): rounded like the zoom box, in the dock's tint. */\n"
         "  background: var(--loafer-pdf-soft, rgba(0, 0, 0, 0.5)) fixed;\n"
         "  border: none;\n"
         "  border-radius: 8px;\n"
         "  color: inherit;\n",
         "viewer_page_selector.css: the page box")
    edit(pdf + "/elements/viewer_thumbnail.css",
         "  --focus-border-color: var(--google-blue-300);\n",
         "  --focus-border-color: var(--loafer-pdf-select, var(--google-blue-300));\n",
         "viewer_thumbnail.css: the chosen page's outline")
    # Print preview's own viewer: only the area around the paper, its
    # plugin's background, is print preview's -- the field shade, as print
    # preview's own preview area is.
    edit(pdf + "/index_print.html",
         '  <link rel="stylesheet" href="index.css">\n\n  <style>\n',
         '  <link rel="stylesheet" href="index.css">\n'
         '  <!-- Loafer (LOAF-247): the space\'s colours, around the paper. -->\n  '
         + COLORS_CSS +
         '\n  <style>\n'
         '    /* LOAF-255/262: see-through, the plugin too (getBackgroundColor\n'
         '       reads this), so print preview\'s own rounded field shows round\n'
         '       the paper -- solid, or over a gradient space\'s gradient, which\n'
         '       colors.css would otherwise paint here again, misaligned. */\n'
         '    html:not(#z):not(#loafer),\n'
         '    html:not(#z):not(#loafer) body {\n'
         '      background: transparent !important;\n'
         '    }\n\n',
         "index_print.html: colors.css and a see-through surround")
    edit(pdf + "/pdf_viewer_print.ts",
         "  getBackgroundColor() {\n    return PRINT_PREVIEW_BACKGROUND_COLOR;\n  }\n",
         "  getBackgroundColor() {\n"
         "    return loaferPageBackground(PRINT_PREVIEW_BACKGROUND_COLOR);\n"
         "  }\n",
         "pdf_viewer_print.ts: the paper's surround")
    edit(pdf + "/pdf_viewer_print.ts",
         "    this.pluginController_.setBackgroundColor(\n"
         "        this.dark_ ? PRINT_PREVIEW_DARK_BACKGROUND_COLOR :\n"
         "                     PRINT_PREVIEW_BACKGROUND_COLOR);\n",
         "    this.pluginController_.setBackgroundColor(loaferPageBackground(\n"
         "        this.dark_ ? PRINT_PREVIEW_DARK_BACKGROUND_COLOR :\n"
         "                     PRINT_PREVIEW_BACKGROUND_COLOR));\n",
         "pdf_viewer_print.ts: the paper's surround, on a change")
    edit(pdf + "/pdf_viewer_print.ts",
         "const PRINT_PREVIEW_BACKGROUND_COLOR: number = 0xffdadce0;\n",
         "const PRINT_PREVIEW_BACKGROUND_COLOR: number = 0xffdadce0;\n\n"
         "// Loafer (LOAF-247): the page's computed background (index_print.html),\n"
         "// the space's colours, as the plugin's ARGB; |fallback| without one. On\n"
         "// a gradient space that background is a see-through overlay (LOAF-262):\n"
         "// the plugin then paints nothing there, and the gradient shows.\n"
         "function loaferPageBackground(fallback: number): number {\n"
         "  const style = getComputedStyle(document.documentElement);\n"
         "  const m = style.backgroundColor.match(\n"
         "      /^rgba?\\((\\d+), (\\d+), (\\d+)(?:, ([\\d.]+))?\\)$/);\n"
         "  if (!m) {\n"
         "    return fallback;\n"
         "  }\n"
         "  const a = m[4] === undefined ? 1 : Number(m[4]);\n"
         "  if (a < 1) {\n"
         "    return 0;  // see-through: the gradient behind shows (LOAF-262)\n"
         "  }\n"
         "  return (0xff000000 | (Number(m[1]) << 16) | (Number(m[2]) << 8) |\n"
         "          Number(m[3])) >>> 0;\n"
         "}\n",
         "pdf_viewer_print.ts: reading the page's background")
    edit(pdf + "/pdf_viewer.ts",
         "  getBackgroundColor(): number {\n    return BACKGROUND_COLOR;\n  }\n",
         "  getBackgroundColor(): number {\n"
         "    // Loafer (LOAF-247): the well behind the pages in the space's colours,\n"
         "    // the page's computed background (index.html); Chromium's grey without.\n"
         "    const bg = getComputedStyle(document.documentElement).backgroundColor;\n"
         "    // A gradient space's page is transparent over its gradient\n"
         "    // (LOAF-262): the well too, so the pages sit on the gradient --\n"
         "    // the plugin clears where it painted white (paint_manager.cc).\n"
         "    if (bg === 'rgba(0, 0, 0, 0)') {\n"
         "      return 0;\n"
         "    }\n"
         "    const m = bg.match(/^rgba?\\((\\d+), (\\d+), (\\d+)(, 1)?\\)$/);\n"
         "    return m ? (0xff000000 | (Number(m[1]) << 16) | (Number(m[2]) << 8) |\n"
         "                Number(m[3])) >>> 0 :\n"
         "               BACKGROUND_COLOR;\n"
         "  }\n",
         "pdf_viewer.ts: the well's colour")

    # --- The PDF viewer's layout (LOAF-261, the maintainer's 1B with T1)
    # -----------
    viewer_layout(pdf)

    # --- The pages' drop shadow, soft on the page's colour (LOAF-261) -----
    edit(root + "/pdf/pdfium/pdfium_engine.cc",
         "  // Page drop shadow parameters.\n"
         "  constexpr double factor = 0.5;\n",
         "  // Page drop shadow parameters.\n"
         "  // Loafer (LOAF-261): a soft shadow. Chromium's 0.5 is made for its\n"
         "  // dark grey well; on the space's colour it read as a dark ring round\n"
         "  // each page, the gaps between them off from the page around.\n"
         "  constexpr double factor = 0.15;\n",
         "pdfium_engine.cc: a soft page shadow")
    edit(root + "/pdf/pdfium/pdfium_engine.cc",
         "  // Page drop shadow parameters.\n",
         "  // Loafer (LOAF-262): over a see-through well (a gradient space's)\n"
         "  // the shadow, blended towards a transparent black background, came\n"
         "  // out an opaque dark bar between pages; and left unpainted, its ring\n"
         "  // showed stale pixels. The ring round the page is cleared instead.\n"
         "  if (SkColorGetA(client_->GetBackgroundColor()) == 0) {\n"
         "    const gfx::Rect ring[] = {\n"
         "        gfx::Rect(shadow_rect.x(), shadow_rect.y(), shadow_rect.width(),\n"
         "                  page_rect.y() - shadow_rect.y()),\n"
         "        gfx::Rect(shadow_rect.x(), page_rect.bottom(), shadow_rect.width(),\n"
         "                  shadow_rect.bottom() - page_rect.bottom()),\n"
         "        gfx::Rect(shadow_rect.x(), page_rect.y(),\n"
         "                  page_rect.x() - shadow_rect.x(), page_rect.height()),\n"
         "        gfx::Rect(page_rect.right(), page_rect.y(),\n"
         "                  shadow_rect.right() - page_rect.right(), page_rect.height()),\n"
         "    };\n"
         "    for (gfx::Rect strip : ring) {\n"
         "      strip.Intersect(clip_rect);\n"
         "      if (!strip.IsEmpty()) {\n"
         "        image_data.erase(SK_ColorTRANSPARENT, gfx::RectToSkIRect(strip));\n"
         "      }\n"
         "    }\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  // Page drop shadow parameters.\n",
         "pdfium_engine.cc: the shadow's ring cleared on a see-through well")
    edit(root + "/pdf/pdfium/pdfium_engine.cc",
         "  int format;\n"
         "  if (has_alpha) {\n",
         "  int format;\n"
         "  // Loafer (LOAF-262): with a see-through background, keep the alpha:\n"
         "  // without it, the separator below each page, filled with transparent\n"
         "  // black, came out an opaque black bar between pages.\n"
         "  if (has_alpha || SkColorGetA(client_->GetBackgroundColor()) == 0) {\n",
         "pdfium_engine.cc: alpha kept on a see-through background")

    # --- A see-through well where the page asks for one (LOAF-262) -------
    # 158 copies the engine's pixels row by row, blending any with alpha onto
    # white, where 157 filled the rect white and drew the image over it.
    edit(root + "/pdf/paint_manager.cc",
         "          case kUnpremul_SkAlphaType:\n"
         "            NonPremulBlend(src_ptr, dest_ptr, skia_rect.width());\n"
         "            break;\n"
         "\n"
         "          case kPremul_SkAlphaType:\n"
         "            PremulBlend(src_ptr, dest_ptr, skia_rect.width());\n"
         "            break;\n",
         "          // Loafer (LOAF-262): copied as they are, not blended with\n"
         "          // white, so a transparent background -- a gradient space's --\n"
         "          // stays see-through and the page's gradient shows round the\n"
         "          // pages. The pages themselves are filled white by the engine,\n"
         "          // as before.\n"
         "          case kUnpremul_SkAlphaType:\n"
         "          case kPremul_SkAlphaType:\n"
         "            memcpy(dest_ptr, src_ptr, copy_size);\n"
         "            break;\n",
         "paint_manager.cc: a cleared well")

    # The frame holding the plugin declares no colour scheme, so it is light;
    # print preview's viewer around it declares "light dark", so on a dark
    # space it is dark -- and a frame whose scheme differs from its parent's
    # gets an opaque backdrop: white round the paper. The same declaration
    # here keeps the two alike, and the frame see-through.
    edit(root + "/components/pdf/browser/plugin_response_writer.cc",
         'static constexpr char kResponseTemplate[] = R"(<!DOCTYPE html>\n'
         '<style>\n'
         'body,\n',
         'static constexpr char kResponseTemplate[] = R"(<!DOCTYPE html>\n'
         '<style>\n'
         '/* Loafer (LOAF-262): the viewer\'s colour scheme, so its backdrop\n'
         '   stays see-through. */\n'
         ':root {\n'
         '  color-scheme: light dark;\n'
         '}\n'
         '\n'
         'body,\n',
         "plugin_response_writer.cc: the viewer's colour scheme")

    # --- Print preview's frame and look (LOAF-255, the maintainer's 3A)
    # ------------
    print_preview_frame(root)
    print_preview_look(pp)


def viewer_layout(pdf):
    """A calm top -- the title, download, print and more -- and the rest of
    the toolbar in a dock of tinted glass at the bottom; the thumbnails a rail
    of the same glass, floating beside the page, which moves aside for it.
    Pressed buttons and the chosen page in the accent. The pages themselves
    are the plugin's: their corners and shadow stay its own."""
    tb = pdf + "/elements/viewer_toolbar.html"
    edit(tb,
         '  <div id="start">\n'
         '    <cr-icon-button id="sidenavToggle" iron-icon="pdf:menu"\n'
         '        title="$i18n{sidebarLabel}" aria-label="$i18n{sidebarLabel}"\n'
         '        aria-expanded="${this.getAriaExpanded_()}"\n'
         '        @click="${this.onSidenavToggleClick_}">\n'
         '    </cr-icon-button>\n'
         '    <span id="title">${this.docTitle}</span>\n'
         '  </div>\n'
         '  <div id="center">\n',
         '  <div id="start">\n'
         '    <span id="loafer-badge" aria-hidden="true">PDF</span>\n'
         '    <span id="title">${this.docTitle}</span>\n'
         '  </div>\n'
         '  <div id="center">\n'
         '    <!-- Loafer (LOAF-261): the thumbnails\' button, first in the dock. -->\n'
         '    <cr-icon-button id="sidenavToggle" iron-icon="pdf:menu"\n'
         '        title="$i18n{sidebarLabel}" aria-label="$i18n{sidebarLabel}"\n'
         '        aria-expanded="${this.getAriaExpanded_()}"\n'
         '        @click="${this.onSidenavToggleClick_}">\n'
         '    </cr-icon-button>\n'
         '    <span class="vertical-separator"></span>\n',
         "viewer_toolbar.html: the thumbnails' button into the dock")
    edit(pdf + "/elements/viewer_toolbar.css",
         "cr-action-menu hr {\n  border: none;\n  border-top: var(--cr-separator-line);\n}\n",
         "cr-action-menu hr {\n  border: none;\n  border-top: var(--cr-separator-line);\n}\n"
         "\n"
         "/* Loafer (LOAF-261): the top calm, on the page itself; the rest in a\n"
         "   dock of tinted glass, floating at the page's bottom. The glass and\n"
         "   the accent are painted fixed, so each shows its own slice of a\n"
         "   gradient space. No transform on the dock: a fixed background on a\n"
         "   transformed box scrolls with it. */\n"
         ":host #toolbar {\n"
         "  background-color: transparent;\n"
         "}\n"
         "\n"
         "#loafer-badge {\n"
         "  align-items: center;\n"
         "  background: #d93a3a;\n"
         "  border-radius: 6px;\n"
         "  color: white;\n"
         "  display: inline-flex;\n"
         "  flex: none;\n"
         "  font-size: 8px;\n"
         "  font-weight: 800;\n"
         "  height: 20px;\n"
         "  justify-content: center;\n"
         "  width: 20px;\n"
         "}\n"
         "\n"
         ":host #title {\n"
         "  font-weight: 600;\n"
         "  margin-inline-start: 10px;\n"
         "}\n"
         "\n"
         "#end cr-icon-button,\n"
         "viewer-download-controls::part(button) {\n"
         "  --cr-icon-button-size: 32px;\n"
         "  background-color: var(--loafer-pdf-chip, rgba(255, 255, 255, 0.12));\n"
         "  border-radius: 50%;\n"
         "}\n"
         "\n"
         ":host #center {\n"
         "  background: var(--loafer-pdf-glass, rgba(60, 60, 60, 0.9)) fixed;\n"
         "  backdrop-filter: blur(14px) saturate(1.4);\n"
         "  border-radius: 21px;\n"
         "  bottom: 16px;\n"
         "  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2),\n"
         "      inset 0 0 0 1px rgba(255, 255, 255, 0.3);\n"
         "  gap: 2px;\n"
         "  height: 42px;\n"
         "  inset-inline: 0;\n"
         "  margin-inline: auto;\n"
         "  padding: 0 8px;\n"
         "  position: fixed;\n"
         "  width: fit-content;\n"
         "  z-index: 2;\n"
         "}\n"
         "\n"
         "/* Annotating, Chromium's own bottom toolbar is there: the dock above. */\n"
         ":host(:not([annotation-mode='off'])) #center {\n"
         "  bottom: 84px;\n"
         "}\n"
         "\n"
         "#center .vertical-separator {\n"
         "  height: 16px;\n"
         "  margin-inline: 4px;\n"
         "}\n"
         "\n"
         "#center viewer-page-selector {\n"
         "  height: 32px;\n"
         "  margin-inline-end: 4px;\n"
         "}\n"
         "\n"
         "#center input {\n"
         "  background: var(--loafer-pdf-soft, rgba(0, 0, 0, 0.5)) fixed;\n"
         "  border-radius: 8px;\n"
         "}\n"
         "\n"
         ":host #fit {\n"
         "  margin-inline-start: 4px;\n"
         "}\n"
         "\n"
         "#sidenavToggle[aria-expanded='true'],\n"
         ".annotate-button.active,\n"
         ":host([more-menu-open_]) #more {\n"
         "  --cr-icon-button-fill-color: currentColor;\n"
         "  background: var(--loafer-pdf-soft, var(--active-button-bg)) fixed;\n"
         "  border-radius: 50%;\n"
         "}\n",
         "viewer_toolbar.css: the dock")
    edit(pdf + "/pdf_viewer.css",
         "#scroller:fullscreen {\n  overflow: hidden;\n}\n",
         "#scroller:fullscreen {\n  overflow: hidden;\n}\n"
         "\n"
         "/* Loafer (LOAF-261): the thumbnails a rail of tinted glass, floating\n"
         "   beside the page, the page's full height inside a margin; the page\n"
         "   moves aside while it's open. */\n"
         ":host #sidenav-container {\n"
         "  backdrop-filter: blur(14px) saturate(1.4);\n"
         "  background: var(--loafer-pdf-glass, transparent) fixed;\n"
         "  border-inline-end: none;\n"
         "  border-radius: 16px;\n"
         "  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);\n"
         "  margin: 4px 0 12px 12px;\n"
         "  width: fit-content;\n"
         "}\n"
         "\n"
         ":host #sidenav-container[closed] {\n"
         "  margin: 0;\n"
         "  width: 0;\n"
         "}\n",
         "pdf_viewer.css: the thumbnails rail")
    edit(pdf + "/elements/viewer_pdf_sidenav.css",
         "#icons {\n  display: flex;\n",
         "/* Loafer (LOAF-261): the rail is its container's glass; as wide as\n"
         "   its thumbnails, and the outline's and attachments' icons. */\n"
         ":host(:not([hidden])) {\n"
         "  background-color: transparent;\n"
         "  min-width: 0;\n"
         "  width: auto;\n"
         "}\n"
         "\n"
         ":host #content {\n"
         "  color: var(--loafer-pdf-on, white);\n"
         "  flex: none;\n"
         "  width: 140px;\n"
         "}\n"
         "\n"
         "#icons {\n  display: flex;\n",
         "viewer_pdf_sidenav.css: the rail's width")
    # In the :host rule upstream has, not a second one: M157's stylelint
    # refuses a duplicate selector (no-duplicate-selectors).
    edit(pdf + "/elements/viewer_thumbnail_bar.css",
         ":host {\n  display: block;\n  height: 100%;\n}\n",
         ":host {\n  display: block;\n  height: 100%;\n"
         "  /* Loafer (LOAF-261): the pages run to the rail's bottom edge and\n"
         "     fade out there as they scroll; a thin bar shows where. */\n"
         "  mask-image: linear-gradient(180deg, black calc(100% - 44px), transparent);\n"
         "  padding-inline-end: 0;\n"
         "  scrollbar-color: color-mix(in srgb, currentColor 30%, transparent) transparent;\n"
         "  scrollbar-width: thin;\n"
         "}\n",
         "viewer_thumbnail_bar.css: the fading rail")
    edit(pdf + "/elements/viewer_thumbnail_bar.css",
         "viewer-thumbnail {\n  padding-top: 24px;\n}\n",
         "viewer-thumbnail {\n  padding-top: 24px;\n}\n"
         "\n"
         "/* Loafer (LOAF-261): the pages closer together. */\n"
         ":host viewer-thumbnail {\n"
         "  padding-top: 16px;\n"
         "}\n",
         "viewer_thumbnail_bar.css: the fading rail")
    edit(pdf + "/elements/viewer_thumbnail.css",
         "#pageNumber {\n  line-height: 1;\n}\n",
         "#pageNumber {\n  line-height: 1;\n}\n"
         "\n"
         "/* Loafer (LOAF-261): rounded pages; the chosen one ringed and its\n"
         "   number on a pill, both the accent, fixed so a gradient space gives\n"
         "   each its own colour as the rail scrolls. */\n"
         ":host #thumbnail {\n"
         "  border-radius: 4px;\n"
         "  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.15);\n"
         "  position: relative;\n"
         "}\n"
         "\n"
         "#thumbnail canvas {\n"
         "  border-radius: 4px;\n"
         "}\n"
         "\n"
         ":host(:not([is-active])) canvas:not(:hover) {\n"
         "  opacity: 0.8;\n"
         "}\n"
         "\n"
         ":host([is-active]) #thumbnail,\n"
         ":host([is-active]:focus-visible) #thumbnail {\n"
         "  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.7);\n"
         "}\n"
         "\n"
         ":host([is-active]) #thumbnail::before {\n"
         "  background: var(--loafer-pdf-accent, var(--google-blue-300)) fixed;\n"
         "  border-radius: 7px;\n"
         "  content: '';\n"
         "  inset: -4px;\n"
         "  mask: linear-gradient(black 0 0) content-box, linear-gradient(black 0 0);\n"
         "  mask-composite: exclude;\n"
         "  padding: 3px;\n"
         "  pointer-events: none;\n"
         "  position: absolute;\n"
         "}\n"
         "\n"
         ":host #pageNumber {\n"
         "  border-radius: 7px;\n"
         "  display: block;\n"
         "  margin-inline: auto;\n"
         "  width: fit-content;\n"
         "  font-size: 11px;\n"
         "  font-weight: 600;\n"
         "  padding: 2px 7px;\n"
         "}\n"
         "\n"
         ":host([is-active]) #pageNumber {\n"
         "  background: var(--loafer-pdf-accent, transparent) fixed;\n"
         "  color: var(--loafer-pdf-on-accent, inherit);\n"
         "}\n",
         "viewer_thumbnail.css: the chosen page")


def print_preview_frame(root):
    """Print preview's dialog as one of Loafer's cards: 14 px corners and its
    page rounded inside them, where Chromium's frame was square; and the page
    card's full size, 16 px in all round, where it stopped at 660 px high
    with the page's scrim showing below it. Only with Chromium's toolbar
    hidden, Loafer's own layout."""
    cw = root + "/chrome/browser/ui/views/constrained_web_dialog_delegate_views.cc"
    edit(cw, '#include "ui/views/controls/webview/webview.h"\n',
         '#include "ui/views/controls/webview/webview.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "ui/gfx/geometry/rounded_corners_f.h"\n'
         '#include "ui/views/bubble/bubble_border.h"\n'
         '#include "ui/views/bubble/bubble_frame_view.h"\n'
         '#include "ui/views/layout/layout_provider.h"\n',
         "constrained_web_dialog_delegate_views.cc: includes")
    edit(cw,
         "std::unique_ptr<views::FrameView> ConstrainedDialogWebView::CreateFrameView(\n"
         "    views::Widget* widget) {\n"
         "  return views::DialogDelegate::CreateDialogFrameView(widget);\n"
         "}\n",
         "std::unique_ptr<views::FrameView> ConstrainedDialogWebView::CreateFrameView(\n"
         "    views::Widget* widget) {\n"
         "  // Loafer (LOAF-255): rounded like Loafer's cards, the page inside\n"
         "  // too. DialogDelegate's frame rounds only a DialogDelegate, which\n"
         "  // this WidgetDelegate isn't.\n"
         "  if (loafer::shell::ToolbarHidden()) {\n"
         "    constexpr float kRadius = 14.f;\n"
         "    auto border = std::make_unique<views::BubbleBorder>(\n"
         "        views::BubbleBorder::FLOAT, views::BubbleBorder::DIALOG_SHADOW);\n"
         "    border->set_rounded_corners(gfx::RoundedCornersF(kRadius));\n"
         "    auto frame = std::make_unique<views::BubbleFrameView>(\n"
         "        views::LayoutProvider::Get()->GetInsetsMetric(\n"
         "            views::INSETS_DIALOG_TITLE),\n"
         "        gfx::Insets());\n"
         "    frame->SetBubbleBorder(std::move(border));\n"
         "    return frame;\n"
         "  }\n"
         "  return views::DialogDelegate::CreateDialogFrameView(widget);\n"
         "}\n"
         "\n"
         "void ConstrainedDialogWebView::AddedToWidget() {\n"
         "  views::WebView::AddedToWidget();\n"
         "  // Loafer (LOAF-255): the page rounded inside the frame's corners; its\n"
         "  // native view exists only once it's in the widget.\n"
         "  if (loafer::shell::ToolbarHidden()) {\n"
         "    holder()->SetNativeViewCornerRadii(gfx::RoundedCornersF(14.f));\n"
         "  }\n"
         "}\n",
         "constrained_web_dialog_delegate_views.cc: rounded")
    edit(cw,
         "  // views::WebView:\n"
         "  bool AcceleratorPressed(const ui::Accelerator& accelerator) override;\n",
         "  // views::WebView:\n"
         "  bool AcceleratorPressed(const ui::Accelerator& accelerator) override;\n"
         "  void AddedToWidget() override;  // Loafer (LOAF-255)\n",
         "constrained_web_dialog_delegate_views.cc: AddedToWidget")
    pc = root + "/chrome/browser/printing/print_preview_dialog_controller.cc"
    edit(pc, '#include "chrome/browser/task_manager/web_contents_tags.h"\n',
         '#include "chrome/browser/task_manager/web_contents_tags.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"  // nogncheck\n',
         "print_preview_dialog_controller.cc: include")
    edit(pc,
         "  if (host)\n"
         "    size->SetToMax(host->GetMaximumDialogSize());\n",
         "  // Loafer (LOAF-255): the page card's full size, 16 px in all round:\n"
         "  // the host's room already starts 16 px below the page's top\n"
         "  // (gen-shell.py, LOAF-93), so 16 off its height and 32 off its width.\n"
         "  if (host && loafer::shell::ToolbarHidden()) {\n"
         "    const gfx::Size room = host->GetMaximumDialogSize();\n"
         "    *size = gfx::Size(std::max(room.width() - 32, kMinDialogSize.width()),\n"
         "                      std::max(room.height() - 16, kMinDialogSize.height()));\n"
         "    return;\n"
         "  }\n"
         "  if (host)\n"
         "    size->SetToMax(host->GetMaximumDialogSize());\n",
         "print_preview_dialog_controller.cc: the page card's size")


def print_preview_look(pp):
    """Inside print preview, Loafer Settings' look: each setting a row on a
    card, the choices pills, the page count a pill, full-width Cancel and
    Print, and the paper on a rounded field inset in the dialog. Chromium's
    checkboxes stay checkboxes: cr-checkbox has no switch form to restyle."""
    ui = pp + "/ui"
    edit(ui + "/print_preview_vars.css",
         "  --print-preview-settings-border: 1px solid var(--google-grey-200);\n",
         "  --print-preview-settings-border: 1px solid var(--color-sys-divider,\n"
         "      var(--google-grey-200));\n",
         "print_preview_vars.css: lines in the line colour")
    edit(ui + "/sidebar.css",
         "  border-inline-start: var(--print-preview-settings-border);\n",
         "  /* Loafer (LOAF-255): no line beside the settings -- the paper's\n"
         "     field is inset on its own; over a gradient the line read as a\n"
         "     thin light stripe. */\n"
         "  border-inline-start: none;\n",
         "sidebar.css: no line beside the settings")
    edit(ui + "/settings_section.css",
         "::slotted([slot=controls]) {\n  flex: 1;\n  overflow: hidden;\n}\n",
         "::slotted([slot=controls]) {\n  flex: 1;\n  overflow: hidden;\n}\n"
         "\n"
         "/* Loafer (LOAF-255): each setting a row on a card. */\n"
         ":host(:not([hidden])) {\n"
         "  background-color: var(--color-sys-state-header-hover, transparent);\n"
         "  border-radius: 10px;\n"
         "  margin: 0 var(--print-preview-sidebar-margin) 6px;\n"
         "  padding: 2px 12px;\n"
         "}\n",
         "settings_section.css: rows on cards")
    edit(ui + "/print_preview_shared.css",
         "  --md-select-width: calc(100% - 2 * var(--print-preview-sidebar-margin));\n}\n",
         "  --md-select-width: calc(100% - 2 * var(--print-preview-sidebar-margin));\n}\n"
         "\n"
         "/* Loafer (LOAF-255): the choices as pills, in the selected row's colour. */\n"
         ":host select.md-select {\n"
         "  background-color: var(--color-sys-tonal-container);\n"
         "  border: none;\n"
         "  border-radius: 14px;\n"
         "  color: var(--color-sys-on-surface);\n"
         "  font-weight: 600;\n"
         "  margin-inline: 0;\n"
         "  --md-select-width: 100%;\n"
         "}\n",
         "print_preview_shared.css: pill choices")
    edit(ui + "/button_strip.css",
         ":host cr-button:last-child {\n  margin-inline-end: 0;\n}\n",
         ":host cr-button:last-child {\n  margin-inline-end: 0;\n}\n"
         "\n"
         "/* Loafer (LOAF-255): Cancel and Print side by side, full width. */\n"
         ":host(:not([hidden])) {\n"
         "  padding-inline-start: var(--print-preview-sidebar-margin);\n"
         "}\n"
         "\n"
         ":host cr-button {\n"
         "  border-radius: 16px;\n"
         "  flex: 1;\n"
         "  height: 36px;\n"
         "}\n",
         "button_strip.css: full-width buttons")
    edit(ui + "/header.css",
         ".summary {\n  font-weight: 500;\n}\n",
         ".summary {\n  font-weight: 500;\n}\n"
         "\n"
         "/* Loafer (LOAF-255): the title firmer, the page count a pill. */\n"
         ":host .title {\n"
         "  font-weight: 600;\n"
         "}\n"
         "\n"
         ":host .summary {\n"
         "  background-color: var(--color-sys-state-header-hover, transparent);\n"
         "  border-radius: 10px;\n"
         "  font-size: 12px;\n"
         "  padding: 2px 10px;\n"
         "}\n",
         "header.css: the page count a pill")
    edit(ui + "/preview_area.css",
         "span.jumping-dots > span {\n",
         "/* Loafer (LOAF-255): the paper on a rounded field, inset in the dialog. */\n"
         ":host(:not([hidden])) {\n"
         "  background-color: var(--preview-area-background-color);\n"
         "  clip-path: inset(0 round 12px);\n"
         "  height: calc(100% - 20px);\n"
         "  margin: 10px;\n"
         "}\n"
         "\n"
         "span.jumping-dots > span {\n",
         "preview_area.css: the rounded field")
    edit(ui + "/app.css",
         "#preview-area-container {\n"
         "  align-items: center;\n"
         "  background-color: var(--preview-area-background-color);\n",
         "#preview-area-container {\n"
         "  align-items: center;\n"
         "  /* Loafer (LOAF-255): the dialog's page around the rounded field. */\n"
         "  background-color: var(--color-sys-surface,\n"
         "      var(--preview-area-background-color));\n",
         "app.css: the page around the paper's field")


if __name__ == "__main__":
    main()
