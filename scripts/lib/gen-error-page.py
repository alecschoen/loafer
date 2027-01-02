#!/usr/bin/env python3
"""The error page, Chromium's warning pages and the crashed page in Loafer's
look (LOAF-304, LOAF-306; from the page tour LOAF-285).

  gen-error-page.py <chromium work tree>

"This site can't be reached", the certificate, clock and Wi-Fi sign-in
warnings and the connection help pages were white on every space. They
aren't WebUI (the help pages share their stylesheet), so they can't load
colors.css: when one commits in a space's tab, NetErrorTabHelper calls
loafer::shell::TintErrorPage() (page_colors.cc, overrides/), which puts the
space's colours on it as --loafer-* custom properties with the class
loafer-space. Here, the stylesheets use them:

  - interstitial_core.css, which all of these pages load: its body
    variables -- page, text, heading, links, buttons, quiet surfaces -- on
    the space's, the page the space's shade (the gradient on a gradient
    space), the buttons Loafer's pills: the main one solid in the text's
    colour, the others soft. Without the class, nothing changes.
  - neterror.css: the error page's own links, secondary buttons, notes and
    the frame-sized error box.
  - The icons, in Lucide's line (the maintainer's picks, 2026-10-18), drawn as CSS
    masks in the page's dim text colour -- red for the warnings that are
    dangerous -- whatever the space, light or dark: "can't be reached" a
    file with a frown, an administrator's block Lucide info, certificate
    warnings shield-alert, the wrong clock clock-alert, Wi-Fi sign-in
    log-in, a lookalike address lightbulb, a required work profile
    building-2. The offline page's game -- its dinosaur, cacti, clouds and
    score -- is recoloured by the browser with the page (TintErrorPage);
    here its night mode stops inverting the tinted page (LOAF-307).
  - crashed_tab_old.icon and sad_tab.icon ("Aw, Snap!"): the same file,
    knocked out -- crossed eyes, the frown -- in Chromium's vector format.
    On a gradient space the crashed page, a native view, paints the page's
    gradient (sad_tab_view.cc, TabPageGradientBackground) instead of its
    dialog colour, the flat midpoint.

A cancelled certificate's warning has words of its own (LOAF-614): what it
means and who checked. Chromium's offered another try and Google's help.

On Android (LOAF-439, for Loafer Mobile) there is no window to read the
colours from: NetErrorTabHelper calls loafer::tint::TintErrorPage()
(overrides/chrome/browser/ui/loafer/tint/, which //chrome/browser/net
depends on only under is_android) instead, which takes the tab's space from
a source the app registers and puts on the same properties by the same
rules. Desktop's call and build are as they were.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys
import urllib.parse


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def append(path, text, what):
    src = open(path, encoding="utf-8").read()
    if "LOAF-304" in src:
        sys.exit("error: %s already has LOAF-304's rules" % path)
    if not src.endswith("\n"):
        src += "\n"
    open(path, "w", encoding="utf-8").write(src + "\n" + text)
    print("   %s: done" % what)


# --- The icons ---------------------------------------------------------------
# Lucide's paths (lucide.dev) on its 24 grid, drawn at the pages' 72 pixels:
# a 0.5 line is 1.5 pixels, as Loafer's own icons are (LOAF-294).
LINE = 0.5
FILE = '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z M14 2v4a2 2 0 0 0 2 2h4"/>'
# The face picked for the error page (LOAF-304, "A, thicker mouth"): dots
# for eyes, a 2.25-pixel frown.
DOTS = ('<circle cx="9.5" cy="13" r="1.15" fill="#000" stroke="none"/>'
        '<circle cx="14.5" cy="13" r="1.15" fill="#000" stroke="none"/>')
FROWN = '<path d="M9.5 17.5c1.5-1 3.5-1 5 0" stroke-width="0.75"/>'
ICONS = {
    "frown": FILE + DOTS + FROWN,
    "info": '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    "shield-alert": ('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 '
                     '1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'
                     '<path d="M12 8v4"/><path d="M12 16h.01"/>'),
    "clock-alert": ('<path d="M12 6v6l4 2"/><path d="M16 21.16a10 10 0 1 1 5-13.516"/>'
                    '<path d="M20 11.5v6"/><path d="M20 21.5h.01"/>'),
    "log-in": ('<path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>'
               '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>'),
    "lightbulb": ('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 '
                  '3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>'),
    "building-2": ('<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/>'
                   '<path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>'
                   '<path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/>'
                   '<path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>'),
}
DIM = "var(--loafer-dim-text, var(--text-color, #5f6368))"
WARN = "var(--loafer-warn-text, #d93025)"


def mask(name):
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" '
           'stroke-width="%s" stroke-linecap="round" stroke-linejoin="round">%s</svg>' % (LINE, ICONS[name]))
    return 'url("data:image/svg+xml,%s")' % urllib.parse.quote(svg, safe=" /=:,.-")


def icon_rule(selector, name, colour, extra=""):
    return ("%s {\n"
            "  background-color: %s;\n"
            "  background-image: none;\n"
            "  filter: none;\n"
            "  -webkit-mask: %s center / contain no-repeat;\n"
            "  mask: %s center / contain no-repeat;\n"
            "%s"
            "}\n" % (selector, colour, mask(name), mask(name), extra))


# --- The colours -------------------------------------------------------------
CORE = """/* Loafer (LOAF-304): in the space's colours, as the browser sets them
   (loafer::shell::TintErrorPage). Without the class, Chromium's. */
html.loafer-space {
  background: var(--loafer-page-gradient, var(--loafer-page));
  min-height: 100%;
}

html.loafer-space body {
  --background-color: var(--loafer-page);
  --error-code-color: var(--loafer-dim-text);
  --heading-color: var(--loafer-text);
  --link-color: var(--loafer-text);
  --primary-button-fill-color: var(--loafer-text);
  --primary-button-fill-color-active: var(--loafer-text);
  --primary-button-text-color: var(--loafer-button-text);
  --quiet-background-color: var(--loafer-field);
  --secondary-button-border-color: transparent;
  --secondary-button-fill-color: var(--loafer-field);
  --secondary-button-hover-border-color: transparent;
  --secondary-button-hover-fill-color: var(--loafer-pill);
  --secondary-button-text-color: var(--loafer-text);
  --small-link-color: var(--loafer-text);
  --text-color: var(--loafer-dim-text);
  background: none;
}

html.loafer-space button {
  border-radius: 999px;
}

html.loafer-space a {
  color: var(--loafer-text);
}
"""

NETERROR = """/* Loafer (LOAF-304): the error page's own colours on the space's. */
html.loafer-space #suggestions-list a,
html.loafer-space .link-button {
  color: var(--loafer-text);
}

html.loafer-space .secondary-button {
  background: var(--loafer-field);
  border: none;
  color: var(--loafer-text);
}

html.loafer-space .suggestion-body,
html.loafer-space #sub-frame-error-details {
  color: var(--loafer-dim-text);
}

html.loafer-space #sub-frame-error {
  background-color: var(--loafer-field);
}

html.loafer-space #sub-frame-error:hover {
  background-color: var(--loafer-pill);
}

/* Loafer (LOAF-307): the offline page's game on the space, its sprites
   recoloured by the browser (TintErrorPage): night mode keeps its moon and
   stars but doesn't invert the page, and dark mode doesn't invert the
   canvas -- either would turn the space's colours into their opposites. */
html.loafer-space.offline.inverted {
  background: var(--loafer-page-gradient, var(--loafer-page));
  filter: none;
}

html.loafer-space.offline.inverted body {
  background-color: transparent;
}

/* In dark mode Chromium inverts the game's canvas, its sprites drawn dark
   for a white page; recoloured for the space, they're right as they are. */
html.loafer-space .runner-canvas {
  filter: none;
}

html.loafer-space .slow-speed-option {
  background: var(--loafer-field);
  color: var(--loafer-text);
}

/* Loafer (LOAF-306): its icons in Lucide's line, in the dim text colour. */
""" + icon_rule(".icon-generic", "frown", DIM, "  content: normal;\n  height: 72px;\n  width: 72px;\n") + "\n" \
    + icon_rule(".icon-info", "info", DIM, "  content: normal;\n  height: 72px;\n  width: 72px;\n")

INTERSTITIALS = [
    # file, selector, icon, colour
    ("interstitial_ssl.css", ".ssl .icon", "shield-alert", WARN),
    ("interstitial_enterpriseblock.css", ".enterprise-block .icon", "shield-alert", WARN),
    ("interstitial_badclock.css", ".bad-clock .icon", "clock-alert", DIM),
    ("interstitial_captiveportal.css", ".captive-portal .icon", "log-in", DIM),
    ("interstitial_lookalikeurl.css", ".lookalike-url .icon", "lightbulb", DIM),
    ("interstitial_managedprofilerequired.css", ".managed-profile-required .icon", "building-2", DIM),
]


# --- The crashed page ----------------------------------------------------------
# Drawn at 48 pixels on a 24 canvas: a line of 0.75 is 1.5 pixels; the cross
# eyes 1.75, the frown 2.25. Round caps are the format's default.
SAD_TAB = """CANVAS_DIMENSIONS, 24,
// Loafer (LOAF-306): the error page's file, knocked out -- crossed eyes and
// its frown -- in Lucide's line, for the crashed page ("Aw, Snap!").
STROKE, 0.75f,
MOVE_TO, 15, 2,
H_LINE_TO, 6,
ARC_TO, 2, 2, 0, 0, 0, 4, 4,
V_LINE_TO, 20,
ARC_TO, 2, 2, 0, 0, 0, 6, 22,
H_LINE_TO, 18,
ARC_TO, 2, 2, 0, 0, 0, 20, 20,
V_LINE_TO, 7,
CLOSE,
MOVE_TO, 14, 2,
V_LINE_TO, 6,
ARC_TO, 2, 2, 0, 0, 0, 16, 8,
H_LINE_TO, 20,
NEW_PATH,
STROKE, 0.875f,
MOVE_TO, 8.6f, 11.6f,
R_LINE_TO, 1.8f, 1.8f,
MOVE_TO, 10.4f, 11.6f,
R_LINE_TO, -1.8f, 1.8f,
MOVE_TO, 13.6f, 11.6f,
R_LINE_TO, 1.8f, 1.8f,
MOVE_TO, 15.4f, 11.6f,
R_LINE_TO, -1.8f, 1.8f,
NEW_PATH,
STROKE, 1.125f,
MOVE_TO, 9.5f, 17.5f,
R_CUBIC_TO, 1.5f, -1, 3.5f, -1, 5, 0
"""


def replace_icon(path, first, what):
    """Keeps the licence header, replaces the drawing from |first| on."""
    src = open(path, encoding="utf-8").read()
    at = src.find(first)
    if at < 0:
        sys.exit("error: anchor for %s not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src[:at] + SAD_TAB)
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-error-page.py <chromium_src_root>")
    root = sys.argv[1]

    helper = root + "/chrome/browser/net/net_error_tab_helper.cc"
    edit(helper, '#include "chrome/browser/profiles/profile.h"\n',
         '#include "chrome/browser/profiles/profile.h"\n'
         '#include "chrome/browser/ui/loafer/shell/page_colors.h"\n',
         "net_error_tab_helper.cc: include")
    edit(helper,
         '#elif BUILDFLAG(IS_ANDROID)\n'
         '#include "components/enterprise/net/content/enterprise_proxy_tab_helper.h"\n',
         '#elif BUILDFLAG(IS_ANDROID)\n'
         '#include "chrome/browser/ui/loafer/tint/error_page_tint.h"\n'
         '#include "components/enterprise/net/content/enterprise_proxy_tab_helper.h"\n',
         "net_error_tab_helper.cc: the Android tint's include")
    edit(helper,
         "void NetErrorTabHelper::DidFinishNavigation(\n"
         "    content::NavigationHandle* navigation_handle) {\n",
         "void NetErrorTabHelper::DidFinishNavigation(\n"
         "    content::NavigationHandle* navigation_handle) {\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-304): an error or warning page in the space's colours.\n"
         "  loafer::shell::TintErrorPage(navigation_handle);\n"
         "#else\n"
         "  // Loafer (LOAF-439): on Android, from the colours Loafer Mobile\n"
         "  // supplies for the tab's space.\n"
         "  loafer::tint::TintErrorPage(navigation_handle);\n"
         "#endif\n",
         "net_error_tab_helper.cc: the error page tinted")

    # LOAF-614: the page for a cancelled certificate.
    ssl = root + "/components/security_interstitials/core/ssl_error_ui.cc"
    edit(ssl, '#include "net/base/features.h"\n',
         '#include "net/base/features.h"\n'
         '#include "net/base/net_errors.h"\n'
         '#include "net/cert/loafer_crlite.h"\n', "ssl_error_ui.cc: include")
    edit(ssl,
         "    PopulateNonOverridableStrings(load_time_data);\n"
         "  }\n"
         "}\n",
         "    PopulateNonOverridableStrings(load_time_data);\n"
         "  }\n"
         "\n"
         "  // Loafer (LOAF-614): a cancelled certificate, in its own words. Trying\n"
         "  // again doesn't help, so the button goes back.\n"
         "  if (cert_error_ == net::ERR_CERT_REVOKED && !soft_override_enabled_) {\n"
         "    load_time_data.Set(\"loafer_go_back\", true);\n"
         "    load_time_data.Set(\"tabTitle\", \"Certificate cancelled\");\n"
         "    load_time_data.Set(\"heading\", \"This site's certificate was cancelled\");\n"
         "    load_time_data.Set(\n"
         "        \"primaryParagraph\",\n"
         "        u\"The certificate that proves this is the real <strong>\" +\n"
         "            common_string_util::GetFormattedHostName(request_url_) +\n"
         "            u\"</strong> was cancelled, so Loafer didn't open it. Someone may \"\n"
         "            u\"be posing as the site, or its owner hasn't replaced the \"\n"
         "            u\"certificate yet.\");\n"
         "    load_time_data.Set(\"primaryButtonText\", \"Go back\");\n"
         "    load_time_data.Set(\"openDetails\", \"Details\");\n"
         "    load_time_data.Set(\"closeDetails\", \"Hide details\");\n"
         "    load_time_data.Set(\n"
         "        \"explanationParagraph\",\n"
         "        std::string(\"Certificates get cancelled when they are stolen, issued by \"\n"
         "                    \"mistake, or no longer needed. Loafer checked this on your \"\n"
         "                    \"computer\") +\n"
         "            (loafer::crlite::HasList() ? \", with Mozilla's list.\" : \".\"));\n"
         "    load_time_data.Set(\n"
         "        \"finalParagraph\",\n"
         "        \"Only the site's owner can fix this, with a new certificate.\");\n"
         "  }\n"
         "}\n",
         "ssl_error_ui.cc: a cancelled certificate's words")
    edit(ssl,
         "      if (hard_override_enabled_) {\n",
         "      // Loafer (LOAF-614): typing Chromium's hidden word doesn't open a site\n"
         "      // whose certificate was cancelled; the switch in Settings does.\n"
         "      if (hard_override_enabled_ &&\n"
         "          (cert_error_ != net::ERR_CERT_REVOKED || soft_override_enabled_)) {\n",
         "ssl_error_ui.cc: no hidden way past a cancelled certificate")
    edit(root + "/components/security_interstitials/core/browser/resources/interstitial_large.js",
         "          } else if (overridable) {\n"
         "            sendCommand(SecurityInterstitialCommandId.CMD_DONT_PROCEED);\n",
         "          } else if (overridable ||\n"
         "                     // Loafer (LOAF-614): a cancelled certificate.\n"
         "                     loadTimeData.valueExists('loafer_go_back')) {\n"
         "            sendCommand(SecurityInterstitialCommandId.CMD_DONT_PROCEED);\n",
         "interstitial_large.js: go back from a cancelled certificate")

    # LOAF-439: the Android tint's target, which only Android loads.
    edit(root + "/chrome/browser/net/BUILD.gn",
         '  if (!is_android && !is_chromeos) {\n'
         '    sources += [ "disk_cache_dir_policy_handler.cc" ]\n'
         '  }\n',
         '  if (!is_android && !is_chromeos) {\n'
         '    sources += [ "disk_cache_dir_policy_handler.cc" ]\n'
         '  }\n'
         '\n'
         '  # Loafer (LOAF-439): on Android, the error and warning pages in the\n'
         '  # colours of the tab\'s space, which Loafer Mobile supplies.\n'
         '  if (is_android) {\n'
         '    deps += [ "//chrome/browser/ui/loafer/tint" ]\n'
         '  }\n',
         "chrome/browser/net/BUILD.gn: the Android tint")

    append(root + "/components/security_interstitials/core/common/resources/interstitial_core.css",
           CORE, "interstitial_core.css: the space's colours")
    append(root + "/components/neterror/resources/neterror.css", NETERROR,
           "neterror.css: its colours and icons")
    res = root + "/components/security_interstitials/core/browser/resources/"
    for f, selector, name, colour in INTERSTITIALS:
        append(res + f, "/* Loafer (LOAF-306): Lucide's %s. */\n" % name + icon_rule(selector, name, colour),
               "%s: Lucide %s" % (f, name))

    sad = root + "/chrome/browser/ui/views/sad_tab_view.cc"
    edit(sad, '#include "chrome/browser/ui/views/sad_tab_view.h"\n',
         '#include "chrome/browser/ui/views/sad_tab_view.h"\n'
         '\n'
         '#include "chrome/browser/ui/loafer/shell/page_colors.h"\n',
         "sad_tab_view.cc: include")
    edit(sad, "void SadTabView::AddedToWidget() {\n",
         "void SadTabView::AddedToWidget() {\n"
         "  // Loafer (LOAF-306): on a gradient space, the page's gradient, not\n"
         "  // the dialog colour's flat midpoint.\n"
         "  if (auto background = loafer::shell::TabPageGradientBackground(GetWidget())) {\n"
         "    SetBackground(std::move(background));\n"
         "  }\n",
         "sad_tab_view.cc: the gradient")

    icons = root + "/chrome/app/vector_icons/"
    replace_icon(icons + "crashed_tab_old.icon", "STROKE, 3,\nCAP_SQUARE,\nMOVE_TO, 1.5, 8.5,\n",
                 "crashed_tab_old.icon: the knocked-out file")
    replace_icon(icons + "sad_tab.icon", "CANVAS_DIMENSIONS, 24,\nFILL_RULE_NONZERO,\nMOVE_TO, 7.5f, 16.5f,\n",
                 "sad_tab.icon: the knocked-out file")


if __name__ == "__main__":
    main()
