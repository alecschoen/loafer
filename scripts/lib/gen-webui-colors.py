#!/usr/bin/env python3
"""Chromium's WebUI pages tinted with the space (LOAF-253, LOAF-247's 3a).

  gen-webui-colors.py <chromium work tree>

History, bookmarks, chrome://extensions, Chromium's settings and its
subpages that Loafer still opens draw in a static Google blue on white,
whatever the space. Chromium's own redesign of them, still behind
kWebuiRefresh2026 / kSettingsRefresh2026 in 155, has them load
chrome://theme/colors.css: colours made per tab from the window's colour
provider, whose Material palette is built from the window's user colour --
the space's, as SpacesService sets it. So with the redesign on, a page is a
white page tinted with its space: a green space's history has green tabs and
selection on a pale green page.

That palette tints a white page; the maintainer chose the page in the space's own
colours instead (LOAF-247's 3b), as Loafer's Settings window is drawn. So
colors.css is made from loafer::shell::PageColorProvider() (page_colors.cc,
overrides/): the window's key marked as a page's, whose provider carries
Loafer's page mixer (loafer_space_color_mixer.cc) over Chromium's palette.
The window's own provider would have held the mixer for menus and bubbles
over the space, whose white text and sidebar shades leaked into the pages.

  - ui_features.cc: kWebuiRefresh2026 and kSettingsRefresh2026 on by
    default. Outside these pages they only change the hidden toolbar's
    search field colour (material_chrome_color_mixer.cc). And
    kNonMilestoneUpdateToast off (LOAF-280): this file's one generator.
    kUseActionsForBrowserCommands off too (LOAF-432): with M157's actions
    for browser commands, none of Loafer's own commands ran.
  - theme_source.cc: SendColorsCss takes its provider from
    PageColorProvider(), when the tab's window has a space.
    It also gets PageFallbackCss(): Google's grey and blue palette, which
    the pages fall back to where no system colour reaches (dark-mode icons
    are --google-grey-500), on the space's shades.
    On a gradient space, PageGradientCss() rewrites the stylesheet so the
    page paints the window's two colours, its own shades see-through
    (LOAF-262). And it has the tab watched (WatchPageColors): the PDF viewer, an
    extension page with no colour-change listener of its own, fetches the
    stylesheet again when its tab's colours change (LOAF-260).
  - chrome_content_browser_client.cc: such a page's prefers-color-scheme is
    the space's -- dark where its text is white -- so the colours Chromium's
    pages hard-code per scheme read on the space too.

Seven more pages (LOAF-303, from the page tour LOAF-285): flags, version,
system, apps, inspect, policy and linux-proxy-config were Chromium's grey or
white. None loaded colors.css, so each gets the link (more_pages) and its own
small mapping: its variables -- or, on plain pages, its few hard-coded
colours -- on the page provider's colours, the gradient on a gradient space.
Lit pages' rules go at the end of their components' own stylesheets, as
those are adopted after any <style> in the shadow root. Each colour falls
back to Chromium's light one where colors.css doesn't load. The connection
help pages share the interstitials' stylesheet, so they go with the error
page (LOAF-304).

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


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-webui-colors.py <chromium_src_root>")
    root = sys.argv[1]

    features = root + "/chrome/browser/ui/ui_features.cc"
    for name in ("kWebuiRefresh2026", "kSettingsRefresh2026"):
        edit(features,
             "BASE_FEATURE(%s, base::FEATURE_DISABLED_BY_DEFAULT);\n" % name,
             "// Loafer (LOAF-253): on, so the page is tinted with its space.\n"
             "BASE_FEATURE(%s, base::FEATURE_ENABLED_BY_DEFAULT);\n" % name,
             "ui_features.cc: %s on" % name)

    # Chromium's "Chrome was updated" toast after a patch update of the same
    # milestone (LOAF-280): Loafer's own "What's new" notice in the sidebar
    # says it, with its Chromium line (LOAF-279). Here because this file has
    # one generator, this one.
    edit(features,
         "BASE_FEATURE(kNonMilestoneUpdateToast, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-280): off; Loafer's \"What's new\" says it instead.\n"
         "BASE_FEATURE(kNonMilestoneUpdateToast, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "ui_features.cc: kNonMilestoneUpdateToast off")

    # Chromium's "Continue where you left off" bar at the first starts of a
    # new profile (LOAF-572): Loafer always comes back with its tabs, so it
    # offers what is there already, and its button changes a setting Loafer
    # doesn't show.
    edit(features,
         "BASE_FEATURE(kSessionRestoreInfobar, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-572): off; Loafer brings the tabs back by itself.\n"
         "BASE_FEATURE(kSessionRestoreInfobar, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "ui_features.cc: kSessionRestoreInfobar off")

    # Chromium's own question to be the default browser, a bar across the
    # window from the second start on (LOAF-645): the quick start and
    # Settings ask it.
    edit(root + "/chrome/browser/ui/startup/default_browser_prompt/default_browser_prompt.cc",
         "    did_show_prompt =\n"
         "        DefaultBrowserPromptManager::GetInstance()->MaybeShowPrompt();\n",
         "    // Loafer (LOAF-645): no bar; the quick start and Settings ask.\n",
         "default_browser_prompt.cc: no default browser bar at startup")

    # Windows' two bars after it (LOAF-651): pin Loafer to the taskbar, open
    # PDFs with it. kSeparateDefaultAndPinPrompt picks at random, at each
    # start, whether the pin bar or the default browser's goes first; off, the
    # pin bar only ever comes after the other one's answer, and that answer is
    # always "a bar was shown", which stops it. The answer matters on its own:
    # where Loafer is the default browser already, it would be "none was", and
    # the pin bar would come.
    edit(root + "/chrome/browser/ui/startup/default_browser_prompt/default_browser_prompt.cc",
         "  bool did_show_prompt = false;\n",
         "  // Loafer (LOAF-651): always said to be shown, so that Windows' pin and\n"
         "  // PDF bars, next in line when it isn't, don't come either.\n"
         "  const bool did_show_prompt = true;\n",
         "default_browser_prompt.cc: no other bar in its place")
    edit(features,
         "BASE_FEATURE(kPdfInfoBar, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-651): off; no bar asks to open PDFs with Loafer.\n"
         "BASE_FEATURE(kPdfInfoBar, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "ui_features.cc: kPdfInfoBar off")
    edit(features,
         "BASE_FEATURE(kSeparateDefaultAndPinPrompt,\n"
         "#if BUILDFLAG(IS_WIN)\n"
         "             base::FEATURE_ENABLED_BY_DEFAULT\n",
         "// Loafer (LOAF-651): off on Windows too; no bar asks to pin Loafer.\n"
         "BASE_FEATURE(kSeparateDefaultAndPinPrompt,\n"
         "#if BUILDFLAG(IS_WIN)\n"
         "             base::FEATURE_DISABLED_BY_DEFAULT\n",
         "ui_features.cc: kSeparateDefaultAndPinPrompt off")

    # M157 runs browser commands as actions (kUseActionsForBrowserCommands,
    # on by default): a CommandActionUpdater replaces the command controller's
    # own, and a command without an action -- every one of Loafer's
    # IDC_LOAFER_* -- is neither supported nor run. The command bar, Ctrl+S,
    # the space keys, Ctrl+D, Alt+P, screenshots and the rest did nothing
    # (LOAF-432's suite). Off, commands go through BrowserCommandController::
    # HandleCommandWithDisposition as in 156, Loafer's cases with them, until
    # Loafer's commands are actions of their own. Here because this file has
    # one generator, this one.
    edit(features,
         "BASE_FEATURE(kUseActionsForBrowserCommands, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-432): off; Loafer's own commands have no actions.\n"
         "BASE_FEATURE(kUseActionsForBrowserCommands, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "ui_features.cc: kUseActionsForBrowserCommands off")

    theme = root + "/chrome/browser/ui/webui/theme_source.cc"
    edit(theme, '#include "chrome/browser/ui/color/chrome_color_provider_utils.h"\n',
         '#include "chrome/browser/ui/color/chrome_color_provider_utils.h"\n'
         '#include "chrome/browser/ui/loafer/shell/page_colors.h"\n',
         "theme_source.cc: include")
    edit(theme,
         "  const ui::ColorProvider& color_provider = web_contents->GetColorProvider();\n",
         "  // Loafer (LOAF-253): in a space's window, the page in the space's\n"
         "  // colours, not the window's colours for menus and bubbles over it.\n"
         "  const ui::ColorProvider* page_provider =\n"
         "      loafer::shell::PageColorProvider(web_contents);\n"
         "  const ui::ColorProvider& color_provider =\n"
         "      page_provider ? *page_provider : web_contents->GetColorProvider();\n",
         "theme_source.cc: the page's provider")
    edit(theme,
         "  if (!css_content) {\n"
         "    std::move(callback).Run(nullptr);\n"
         "    return;\n"
         "  }\n",
         "  if (!css_content) {\n"
         "    std::move(callback).Run(nullptr);\n"
         "    return;\n"
         "  }\n"
         "  // Loafer (LOAF-253): Google's palette, which the pages fall back to,\n"
         "  // on the space's shades too.\n"
         "  if (page_provider) {\n"
         "    css_content->append(\n"
         "        loafer::shell::PageFallbackCss(*page_provider, web_contents, url));\n"
         "    // LOAF-262: on a gradient space, the page paints both ends.\n"
         "    loafer::shell::PageGradientCss(*page_provider, web_contents, url,\n"
         "                                   *css_content);\n"
         "    // LOAF-260: the PDF viewer has no listener of its own; the tab\n"
         "    // has it fetch the stylesheet again when its colours change.\n"
         "    loafer::shell::WatchPageColors(web_contents);\n"
         "    // LOAF-292: docked DevTools' surfaces in the space's shades.\n"
         "    css_content->append(\n"
         "        loafer::shell::DevToolsCss(*page_provider, web_contents));\n"
         "  }\n"
         "  // LOAF-326: the interface font, in every window, space or not; the\n"
         "  // page fetches this again when Settings' font changes. DevTools'\n"
         "  // carries the face itself (LOAF-330).\n"
         "  css_content->append(loafer::shell::UiFontCss(web_contents));\n"
         "  loafer::shell::WatchUiFont(web_contents);\n",
         "theme_source.cc: the fallback palette")

    client = root + "/chrome/browser/chrome_content_browser_client.cc"
    edit(client, '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         '#include "chrome/browser/ui/loafer/shell/page_colors.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "chrome_content_browser_client.cc: include")
    # M157 nested the colour mode's choice in an else, with forced colours
    # after it: the end of that block.
    anchor = ("      preferred_color_scheme = ToBlinkPreferredColorScheme(\n"
              "          effective_page_colors.preferred_color_scheme);\n"
              "    }\n"
              "  }\n")
    edit(client, anchor, anchor +
         "  // Loafer (LOAF-253): Chromium's own pages in a space's window are drawn\n"
         "  // in the space's colours, so they take the space's text: dark mode where\n"
         "  // it's white, light where it's dark, and their built-in fallback colours\n"
         "  // read on the space. Loafer's own pages keep the window's mode.\n"
         "  // DevTools, docked in the window, the same (LOAF-292).\n"
         "  if ((security_principal.IsWebUI() ||\n"
         "       security_principal.SchemeIs(content::kChromeDevToolsScheme)) &&\n"
         "      !web_contents->GetVisibleURL().host().starts_with(\"loafer\")) {\n"
         "    if (std::optional<bool> dark =\n"
         "            loafer::shell::PageDarkScheme(web_contents)) {\n"
         "      preferred_color_scheme = *dark\n"
         "                                   ? blink::mojom::PreferredColorScheme::kDark\n"
         "                                   : blink::mojom::PreferredColorScheme::kLight;\n"
         "    }\n"
         "  }\n",
         "chrome_content_browser_client.cc: the page's colour scheme")

    # The redesign puts a subpage's back arrow in the gutter beside the
    # subpage; in the space's colours the subpage is a visible panel, and the
    # arrow hung half outside it (LOAF-265). Room on the header's leading side
    # brings it in, lined up with the content below, the title just after it.
    sub = root + "/chrome/browser/resources/settings/settings_page/settings_subpage.css"
    edit(sub,
         "  #closeButton {\n"
         "    --cr-icon-button-size: 24px;\n"
         "    --cr-icon-button-margin-start: -12px;\n"
         "    --cr-icon-button-margin-end: 8px;\n"
         "    position: absolute;\n"
         "  }\n",
         "  #closeButton {\n"
         "    --cr-icon-button-size: 24px;\n"
         "    --cr-icon-button-margin-start: -12px;\n"
         "    --cr-icon-button-margin-end: 8px;\n"
         "    position: absolute;\n"
         "  }\n"
         "\n"
         "  /* Loafer (LOAF-265): the back arrow inside the subpage's panel. */\n"
         "  .cr-row#headerLine {\n"
         "    padding-inline-start: 32px;\n"
         "  }\n",
         "settings_subpage.css: the back arrow inside the panel")
    more_pages(root)


# LOAF-303: the page provider's colours (colors.css), with Chromium's light
# ones where it doesn't load.
ON = "var(--color-sys-on-surface, #202124)"
DIM = "color-mix(in srgb, var(--color-sys-on-surface, #202124) 85%, transparent)"
PAGE = "var(--color-sys-surface, #fff)"
PAGE_BG = "var(--loafer-page-gradient, var(--color-sys-surface, #fff))"
FIELD = "var(--color-sys-base, #f1f3f4)"
LINE = "var(--color-sys-divider, rgba(0, 0, 0, .12))"
PILL = "var(--color-sys-tonal-container, #e8eaed)"
HOVER = "color-mix(in srgb, var(--color-sys-on-surface, #202124) 8%, transparent)"
COLORS_LINK = '<link rel="stylesheet" href="chrome://theme/colors.css?sets=ui,chrome">'
ROOT = ("html:not(#z) { background: %s; color: %s; }\n"
        "body { background: none; }\n" % (PAGE_BG, ON))


def append(path, text, what):
    src = open(path, encoding="utf-8").read()
    if "LOAF-303" in src:
        sys.exit("error: %s already has LOAF-303's rules" % path)
    if not src.endswith("\n"):
        src += "\n"
    open(path, "w", encoding="utf-8").write(
        src + "\n/* Loafer (LOAF-303): in the space's colours (colors.css). */\n" + text)
    print("   %s: done" % what)


def link_after(path, anchor, what, style=""):
    """colors.css (and |style|, the page's own rules) after |anchor|."""
    extra = COLORS_LINK + "\n"
    if style:
        extra += "<style>/* Loafer (LOAF-303) */\n" + style + "</style>\n"
    edit(path, anchor, anchor + extra, what)


def fill(css):
    """The page provider's colours into |css|'s @NAME@ places."""
    for name, value in (("ON", ON), ("DIM", DIM), ("PAGE_BG", PAGE_BG), ("PAGE", PAGE),
                        ("FIELD", FIELD), ("LINE", LINE), ("PILL", PILL), ("HOVER", HOVER)):
        css = css.replace("@%s@" % name, value)
    return css


# A shadow stylesheet's own rules come first; these sit under
# :host(:not(#z)), so no selector repeats one of the file's (the CSS lint
# forbids it) and each outranks the rule it replaces.
H = ":host(:not(#z))"


def more_pages(root):
    flags = root + "/components/webui/flags/resources/"
    link_after(flags + "flags.html", '<meta name="color-scheme" content="light dark">\n',
               "flags.html: colors.css", ROOT)
    append(flags + "app.css", fill(H + """ {
  --primary-color: @ON@;
  --secondary-color: @DIM@;
  --interactive-color: @ON@;
  --link-color: @ON@;
  --input-background: @FIELD@;
  --separator-color: @LINE@;
  --toolbar-color: @PAGE@;
  --focus-shadow-color: @DIM@;
  background: none;
}
"""), "flags app.css: the page's colours")
    append(flags + "experiment.css", fill(H + """ select {
  background: @FIELD@;
  border: none;
  border-radius: 999px;
  color: @ON@;
}

""" + H + """ option {
  background: @PAGE@;
  color: @ON@;
}

:host(:not(#z):not([is-default_])) select {
  background: @ON@;
  color: @PAGE@;
}

""" + H + """ textarea,
""" + H + """ input {
  background: @FIELD@;
  border: none;
}
"""), "flags experiment.css: choices and fields")

    version = root + "/components/webui/version/resources/"
    link_after(version + "about_version.html",
               '    <meta name="color-scheme" content="light dark">\n', "about_version.html: colors.css")
    append(version + "about_version.css", fill("""html:not(#z) {
  --background-color: @PAGE@;
  --primary-color: @ON@;
  --active-background-color: color-mix(in srgb, var(--color-sys-on-surface, #202124) 16%, transparent);
  --hover-background-color: @HOVER@;
  background: @PAGE_BG@;
}

html:not(#z) body {
  background: none;
}
"""), "about_version.css: the page's colours")

    res = root + "/chrome/browser/resources/"
    link_after(res + "about_sys/about_sys.html",
               '    <link rel="stylesheet" href="chrome://resources/css/text_defaults.css">\n',
               "about_sys.html: colors.css", ROOT)
    append(res + "about_sys/app.css", fill(H + """ #header {
  background: @PILL@;
  border-color: transparent;
  color: @ON@;
}

""" + H + """ #header * {
  color: inherit;
}
"""), "about_sys app.css: the header")
    append(res + "key_value_pair_viewer_shared/key_value_pair_viewer.css", fill(H + """ #second-row h2 {
  color: @ON@;
}

""" + H + """ key-value-pair-entry:nth-child(odd) {
  background: @FIELD@;
}
"""), "key_value_pair_viewer.css: headings and rows")
    append(res + "key_value_pair_viewer_shared/key_value_pair_entry.css", fill(H + """ {
  --cell-border: 1px solid @LINE@;
}
"""), "key_value_pair_entry.css: cell borders")

    link_after(res + "app_home/app_home.html",
               '  <link rel="stylesheet" href="chrome://resources/css/md_colors.css">\n',
               "app_home.html: colors.css",
               ROOT + "html:not(#z) { color-scheme: light dark; }\n")
    append(res + "app_home/app_home_empty_page.css", fill(H + """ {
  --cr-button-text-color: @ON@;
  --cr-button-border-color: @LINE@;
  --cr-button-background-color: @FIELD@;
  color: @ON@;
}
"""), "app_home_empty_page.css: its button")

    link_after(res + "inspect/inspect.html", '<link rel="stylesheet" href="inspect.css">\n',
               "inspect.html: colors.css", ROOT + fill("""body { color: @ON@; }
#navigation .navigation-item, .content-header, .tab-header > button {
  background: none; color: inherit; border-color: @LINE@;
}
.row:hover, .list .row:hover { background-color: @HOVER@; }
.subrow .url, .name, .url { color: inherit; }
#caption, .tab-header:not(.selected) > button, .device-serial,
.browser-header > .browser-user, .invisible-view, .url { color: @DIM@; }
.action, a { color: @ON@; }
dialog, dialog.config { background: @PAGE@; color: @ON@; border-color: @LINE@; }
input[type="text"], input[type="number"] { background: @FIELD@; color: @ON@; border-color: @LINE@; }
"""))

    policy = root + "/components/policy/resources/webui/"
    link_after(policy + "policy.html", '<link rel="stylesheet" href="./policy_shared_vars.css">\n',
               "policy.html: colors.css")
    append(policy + "policy_shared_vars.css", fill("""html:not(#z) {
  --page-background: @PAGE_BG@;
  --text-color: @ON@;
  --link-color: @ON@;
  --table-border: @LINE@;
  --table-header: @FIELD@;
  --table-row-expanded-background: @FIELD@;
  --status-box-background: @FIELD@;
  --search-field-container-background: @FIELD@;
  --search-field-input-text-color: @ON@;
  --search-field-caret-color: @ON@;
  --search-field-icon-background: @DIM@;
  --action-row-button-background: @FIELD@;
  --action-row-button-color: @ON@;
  --action-row-button-border: @LINE@;
  --element-hover: @HOVER@;
  --cr-card-background-color: @FIELD@;
  --cr-separator-color: @LINE@;
  --cr-primary-text-color: @ON@;
  --cr-secondary-text-color: @DIM@;
}
"""), "policy_shared_vars.css: the page's colours")

    about = root + "/chrome/browser/ui/webui/about/about_ui.cc"
    inline = COLORS_LINK.replace('"', '\\"') + "<style>" + ROOT.replace("\n", " ") + "</style>"
    edit(about, '  data.append("<style>body { max-width: 70ex; padding: 2ex 5ex; }</style>");\n',
         '  data.append("<style>body { max-width: 70ex; padding: 2ex 5ex; }</style>");\n'
         "  // Loafer (LOAF-303): in the space's colours.\n"
         '  data.append("' + inline + '");\n',
         "about_ui.cc: linux-proxy-config's colours")


if __name__ == "__main__":
    main()
