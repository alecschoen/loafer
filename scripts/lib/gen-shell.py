#!/usr/bin/env python3
"""Register the Loafer shell WebUI in the five places Chromium
requires. New files ship via overrides/; these are the edits to files
Chromium already has.

The BUILD.gn edits are anchored on the net_export / net_internals WebUIs; the
registrations sit in exactly the five files any WebUI needs. (Until M154 the
anchor was memory_internals, which upstream removed; net_* takes the same
alphabetical slot, so the output lands where it always did.)

  1. chrome/browser/ui/webui/BUILD.gn        source_set for the controller
  2. chrome/browser/BUILD.gn                 core: Loafer's sources, their deps
  3. chrome/browser/resources/BUILD.gn       resources target + output pak
  4. chrome/browser/ui/webui/chrome_web_ui_configs.cc   config registration
  5. tools/gritsettings/resource_ids.spec    resource ID allocation

Missing anchor = hard error. A silently skipped registration produces a build
that succeeds and a WebUI that 404s, which costs an evening to notice.
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%-34s already applied" % what
    if old not in src:
        sys.exit("error: anchor for %s not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%-34s done" % what


CERT_VIEWER_CSS = r"""
/* Loafer (LOAF-141): the site-controls panel's look, in the window's space
   colours. The dialog's window is the browser window's, and takes its
   colours as every Chromium popup in it does (LOAF-131): the sidebar's
   menu colours, read from chrome://theme/colors.css. Without "Colour the
   window too", Chromium's own, light or dark with the system. Every rule
   is under :root, so no selector repeats one above it (the lint forbids
   it), and each outranks the one it replaces. */
:root {
  --loafer-bg: var(--color-dialog-background, #fff);
  --loafer-text: var(--color-dialog-foreground, #1f1f1f);
  --loafer-dim: var(--color-label-foreground-secondary, #5e5e5e);
  --loafer-field: var(--color-textfield-background, rgba(0, 0, 0, .04));
  --loafer-line: var(--color-textfield-outline, rgba(0, 0, 0, .14));
  --loafer-hover: var(--color-menu-item-background-highlighted, rgba(0, 0, 0, .06));
  --loafer-pill: var(--color-menu-item-background-selected, rgba(0, 0, 0, .1));
  /* The Details tab's boxes: the empty window's lighter shade of the space,
     25% white over it (EmptyPageLighten). Their trees draw their rows in
     black, set inside their own shadow DOM where nothing here reaches, so
     on a dark space the shade is lifted until black reads on it. */
  --loafer-card: oklch(from color-mix(in srgb, #fff 25%, var(--loafer-bg)) max(l, .78) c h);
  --cr-tree-row-selected-color: color-mix(in srgb, var(--loafer-bg) 30%, var(--loafer-card));
  --cr-tree-row-border-radius: 7px;
  background: var(--loafer-bg);
  color: var(--loafer-text);
  font-family: 'Segoe UI', system-ui, sans-serif;
  font-size: 13px;
}

:root body {
  background: var(--loafer-bg);
  color: var(--loafer-text);
}

:root #tabbox {
  --tabs-background-color: transparent;
  --tabs-border-color: transparent;
  --tabs-hover-text-color: var(--loafer-text);
  --tabs-unselected-text-color: var(--loafer-dim);
}

/* The tabs as the sidebar's pills, not Chromium's underlined tabs. */
:root #tabbox > [slot='tab'] {
  border: 0;
  border-radius: 8px;
  margin-inline-end: 4px;
  padding: 6px 12px;
}

:root #tabbox > [slot='tab']:hover {
  background: var(--loafer-hover);
}

:root #tabbox > [slot='tab'][selected] {
  background: var(--loafer-pill);
  color: var(--loafer-text);
  font-weight: 600;
  margin-bottom: 0;
}

:root h3 {
  color: var(--loafer-text);
  font-weight: 600;
}

:root .groups > div > div {
  color: var(--loafer-dim);
}

:root .groups .value,
:root .groups .hashvalue {
  color: var(--loafer-text);
}

:root .section-contents {
  background: var(--loafer-card);
  border: 1px solid var(--loafer-line);
  border-radius: 10px;
  color: #1f1f1f;
}

:root #export {
  background: var(--loafer-field);
  border: 0;
  border-radius: 10px;
  color: var(--loafer-text);
  font: inherit;
  font-weight: 600;
  padding: 8px 14px;
}

:root #export:hover {
  background: var(--loafer-hover);
}
"""


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-shell.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. controller source_set, inserted before net_export's.
    anchor = 'source_set("net_export_ui") {'
    block = '''source_set("loafer_commandbar_ui") {
  sources = [
    "loafer_commandbar/loafer_commandbar_page_handler.cc",
    "loafer_commandbar/loafer_commandbar_ui.cc",
    "loafer_commandbar/loafer_moving_in.cc",
    "loafer_commandbar/loafer_moving_in.h",
  ]
  public = [
    "loafer_commandbar/loafer_commandbar_page_handler.h",
    "loafer_commandbar/loafer_commandbar_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_commandbar:mojo_bindings",
    "//components/omnibox/browser",
    "//content/public/browser",
  ]

  deps = [
    ":loafer_history_ui",
    ":loafer_settings_ui",
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_commandbar:resources",
    "//chrome/browser/ui/webui/top_chrome",
    "//components/url_formatter",
    "//ui/webui",

    # The quick start's "Moving in" (LOAF-527): the default browser, the
    # importer, passwords from a file, the file picker.
    "//chrome/browser/affiliations",
    "//chrome/browser/default_browser",
    "//chrome/browser/importer",
    "//chrome/browser/password_manager/factories",
    "//chrome/browser/ui/select_file_policy",
    "//components/password_manager/core/browser/import:importer",
    "//components/password_manager/core/browser/ui",
    "//ui/shell_dialogs",
  ]
}

source_set("loafer_sitecontrols_ui") {
  sources = [
    "loafer_sitecontrols/loafer_sitecontrols_page_handler.cc",
    "loafer_sitecontrols/loafer_sitecontrols_ui.cc",
  ]
  public = [
    "loafer_sitecontrols/loafer_sitecontrols_page_handler.h",
    "loafer_sitecontrols/loafer_sitecontrols_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_sitecontrols:mojo_bindings",
    "//components/page_info",
    "//content/public/browser",
  ]

  deps = [
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_sitecontrols:resources",
    "//chrome/browser/ui/webui/top_chrome",
    "//components/browsing_data/content",
    "//components/content_settings/browser",
    "//ui/webui",
  ]
}

# Loafer's own Settings (LOAF-190): the page in the Settings window.
source_set("loafer_settings_ui") {
  sources = [
    "loafer_settings/loafer_settings_index.cc",
    "loafer_settings/loafer_settings_page_handler.cc",
    "loafer_settings/loafer_settings_ui.cc",
    "loafer_settings/loafer_theme_files.cc",
  ]
  public = [
    "loafer_settings/loafer_settings_index.h",
    "loafer_settings/loafer_theme_files.h",
    "loafer_settings/loafer_settings_page_handler.h",
    "loafer_settings/loafer_settings_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_settings:mojo_bindings",
    "//content/public/browser",
  ]

  deps = [
    "//chrome/browser/profile_resetter",
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_settings:resources",
    "//chrome/browser/resources/loafer_sidebar:resources",
    "//chrome/browser/ui/webui/top_chrome",
    "//components/url_matcher",
    "//components/version_info",
    "//ui/shell_dialogs",
    "//ui/webui",
  ]
}

# Loafer's history page (LOAF-283), and the history it reads
# (loafer_history_bridge).
source_set("loafer_history_ui") {
  sources = [
    "loafer_history/loafer_history_bridge.cc",
    "loafer_history/loafer_history_page_handler.cc",
    "loafer_history/loafer_history_ui.cc",
  ]
  public = [
    "loafer_history/loafer_history_bridge.h",
    "loafer_history/loafer_history_page_handler.h",
    "loafer_history/loafer_history_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_history:mojo_bindings",
    "//components/history/core/browser",
    "//content/public/browser",
  ]

  deps = [
    ":favicon_source",
    "//chrome/browser:browser_process",
    "//chrome/browser/history",
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_history:resources",
    "//components/favicon_base",
    "//components/prefs",
    "//ui/webui",
  ]
}

# Loafer's sync page (LOAF-428): chrome://loafer-sync, loaded hidden by
# loafer::sync::SyncService (chrome/browser/ui/loafer/sync).
source_set("loafer_sync_ui") {
  sources = [
    "loafer_sync/loafer_sync_page_handler.cc",
    "loafer_sync/loafer_sync_ui.cc",
  ]
  public = [
    "loafer_sync/loafer_sync_page_handler.h",
    "loafer_sync/loafer_sync_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_sync:mojo_bindings",
    "//content/public/browser",
  ]

  deps = [
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_sync:resources",
    "//services/network/public/mojom",
    "//ui/webui",
  ]
}

source_set("loafer_sidebar_ui") {
  sources = [
    "loafer_sidebar/loafer_downloads_bridge.cc",
    "loafer_sidebar/loafer_media_bridge.cc",
    "loafer_sidebar/loafer_sidebar_page_handler.cc",
    "loafer_sidebar/loafer_sidebar_ui.cc",
  ]
  public = [
    "loafer_sidebar/loafer_downloads_bridge.h",
    "loafer_sidebar/loafer_media_bridge.h",
    "loafer_sidebar/loafer_sidebar_page_handler.h",
    "loafer_sidebar/loafer_sidebar_ui.h",
  ]

  public_deps = [
    "//chrome/browser/ui/webui/loafer_sidebar:mojo_bindings",
    "//components/download/content/public",
    "//content/public/browser",
    "//services/media_session/public/cpp",
    "//services/media_session/public/mojom",
  ]

  deps = [
    ":loafer_history_ui",
    "//chrome/browser:browser_process",
    "//chrome/browser:icon_manager",
    "//chrome/browser:primitives",
    "//chrome/browser/download",
    "//chrome/browser/profiles:profile",
    "//chrome/browser/resources/loafer_sidebar:resources",
    "//chrome/browser/ui/webui:fileicon_source",
    "//chrome/browser/ui/webui/top_chrome",
    "//components/download/public/common:public",
    "//components/prefs",
    "//components/url_formatter",
    "//net/traffic_annotation",
    "//ui/aura",
    "//ui/base",
    "//ui/base/dragdrop/mojom",
    "//ui/display",
    "//ui/gfx",
    "//ui/views",
    "//ui/webui",
  ]
}

'''
    # Desktop pages (top-chrome WebUI): never built for Android, where
    # top_chrome asserts (Loafer Mobile, LMOB-2). Desktop's build is the same.
    block = ("# Loafer's WebUI pages: desktop only (LMOB-2).\n"
             "if (!is_android) {\n" +
             "".join(("  " + l if l.strip() else l)
                     for l in block.rstrip("\n").splitlines(True)) +
             "\n}\n\n")
    print("   " + edit(root + "/chrome/browser/ui/webui/BUILD.gn",
                       anchor, block + anchor, "ui/webui/BUILD.gn source_set"))

    # 2. dep on the controllers. M153 moved this aggregation: chrome/browser/
    #    ui/BUILD.gn used to depend on each WebUI target directly, and now
    #    chrome/browser/ui/webui/BUILD.gn lists them in its own deps group.
    #    M154 removed memory_internals_ui; net_export_ui follows it.
    #    In its desktop-only list (LMOB-2): Android has no top-chrome WebUI.
    anchor = ('  if (!is_android) {\n'
              '    deps += [\n'
              '      "//chrome/browser/actor/ui:actor_overlay_web_view",\n')
    print("   " + edit(root + "/chrome/browser/ui/webui/BUILD.gn",
                       anchor,
                       '  if (!is_android) {\n'
                       '    deps += [\n'
                       '      ":loafer_commandbar_ui",\n'
                       '      ":loafer_history_ui",\n'
                       '      ":loafer_settings_ui",\n'
                       '      ":loafer_sidebar_ui",\n'
                       '      ":loafer_sitecontrols_ui",\n'
                       '      ":loafer_sync_ui",\n'
                       '      "//chrome/browser/actor/ui:actor_overlay_web_view",\n',
                       "webui/BUILD.gn dep"))

    # M157 dissolved chrome/browser/ui's "ui" target: its files went to small
    # source_sets of their own, what was left to //chrome/browser:core. Loafer's
    # files, which lived in "ui", now live in "core": the one target left with
    # the old circular freedom between //chrome/browser and its ui.
    browser_build = root + "/chrome/browser/BUILD.gn"

    # 2a. Secure DNS's retry (LOAF-9) and the ad blocker (LOAF-381) are
    #     their own targets, built for desktop and Android alike (LMOB-5,
    #     LMOB-6): "core" depends on them everywhere.
    print("   " + edit(browser_build,
                       '  deps = [\n    ":active_use_util",\n',
                       '  deps = [\n'
                       '    "//chrome/browser/ui/loafer/adblock",\n'
                       '    "//chrome/browser/ui/loafer/dns",\n'
                       '    ":active_use_util",\n',
                       "browser BUILD.gn: the DNS retry and ad blocker targets"))

    # 2b. the wrapper host view and the rest join core's desktop sources.
    anchor = '      "repost_form_warning_controller.cc",\n    ]\n'
    add = ('      "loafer/data/import_privacy.cc",\n'
           '      "loafer/data/import_privacy.h",\n'
           '      "loafer/data/kept_sites.cc",\n'
           '      "loafer/data/kept_sites.h",\n'
           '      "loafer/data/loafer_profile_transfer.cc",\n'
           '      "loafer/data/loafer_profile_transfer.h",\n'
           '      "loafer/extensions/extension_access_prompt.cc",\n'
           '      "loafer/extensions/extension_access_prompt.h",\n'
           '      "loafer/extensions/malware_notice.cc",\n'
           '      "loafer/extensions/malware_notice.h",\n'
           '      "loafer/search/site_searches.cc",\n'
           '      "loafer/search/site_searches.h",\n'
           '      "loafer/shell/blocked_pages.cc",\n'
           '      "loafer/shell/blocked_pages.h",\n'
           '      "loafer/shell/own_themes.cc",\n'
           '      "loafer/shell/own_themes.h",\n'
           '      "loafer/shell/page_colors.cc",\n'
           '      "loafer/shell/page_colors.h",\n'
           '      "loafer/shell/pip_bring_back.cc",\n'
           '      "loafer/shell/pip_bring_back.h",\n'
           '      "loafer/shell/pip_toggle.cc",\n'
           '      "loafer/shell/pip_toggle.h",\n'
           '      "loafer/shell/screenshot.cc",\n'
           '      "loafer/shell/screenshot.h",\n'
           '      "loafer/shell/motion.cc",\n'
           '      "loafer/shell/motion.h",\n'
           '      "loafer/shell/prompt_motion.cc",\n'
           '      "loafer/shell/prompt_motion.h",\n'
           '      "loafer/shell/shell_prefs.cc",\n'
           '      "loafer/shell/shell_prefs.h",\n'
           '      "loafer/shell/space_pattern.cc",\n'
           '      "loafer/shell/space_pattern.h",\n'
           '      "loafer/shell/link_window.cc",\n'
           '      "loafer/shell/link_window.h",\n'
           '      "loafer/shell/copy_link.cc",\n'
           '      "loafer/shell/copy_link.h",\n'
           '      "loafer/widevine/widevine_prompt.cc",\n'
           '      "loafer/widevine/widevine_prompt.h",\n'
           '      "loafer/shell/placeholder_tab.cc",\n'
           '      "loafer/shell/placeholder_tab.h",\n'
           '      "loafer/shortcuts/shortcuts.cc",\n'
           '      "views/frame/loafer_commandbar_host.cc",\n'
           '      "views/frame/loafer_space_outline_view.cc",\n'
           '      "views/frame/loafer_space_outline_view.h",\n'
           '      "views/frame/loafer_commandbar_host.h",\n'
           '      "views/frame/loafer_sitecontrols_host.cc",\n'
           '      "views/frame/loafer_sitecontrols_host.h",\n'
           '      "views/frame/loafer_extensions_bridge.cc",\n'
           '      "views/frame/loafer_extensions_bridge.h",\n'
           '      "views/frame/loafer_drag_ghost_view.cc",\n'
           '      "views/frame/loafer_drag_ghost_view.h",\n'
           '      "views/frame/loafer_frozen_page.cc",\n'
           '      "views/frame/loafer_frozen_page.h",\n'
           '      "views/frame/loafer_resize_handle.cc",\n'
           '      "views/frame/loafer_resize_handle.h",\n'
           '      "views/frame/loafer_sidebar_peek.cc",\n'
           '      "views/frame/loafer_sidebar_peek.h",\n'
           '      "views/frame/loafer_sidebar_slide.cc",\n'
           '      "views/frame/loafer_sidebar_slide.h",\n'
           '      "views/frame/loafer_popup_bar.cc",\n'
           '      "views/frame/loafer_popup_bar.h",\n'
           '      "views/frame/loafer_loading_line.cc",\n'
           '      "views/frame/loafer_loading_line.h",\n'
           '      "views/frame/loafer_tab_fade.cc",\n'
           '      "views/frame/loafer_tab_fade.h",\n'
           '      "loafer/shortcuts/shortcuts.h",\n'
           '      "loafer/whats_new/whats_new.cc",\n'
           '      "loafer/whats_new/whats_new.h",\n'
           '      "loafer/certs/cancelled_certs.cc",\n'
           '      "loafer/certs/cancelled_certs.h",\n'
           '      "loafer/certs/signed_list.cc",\n'
           '      "loafer/certs/signed_list.h",\n'
           '      "loafer/update/update_service.cc",\n'
           '      "loafer/update/update_service.h",\n'
           '      "loafer/report/report_problem.cc",\n'
           '      "loafer/report/report_problem.h",\n'
           '      "loafer/spaces/space_tab_data.cc",\n'
           '      "loafer/spaces/space_tab_data.h",\n'
           '      "loafer/spaces/space_storage.cc",\n'
           '      "loafer/spaces/space_storage.h",\n'
           '      "loafer/spaces/spaces_service.cc",\n'
           '      "loafer/spaces/spaces_service.h",\n'
           '      "loafer/spaces/spaces_service_factory.cc",\n'
           '      "loafer/spaces/spaces_service_factory.h",\n'
           '      "loafer/sync/sync_model.cc",\n'
           '      "loafer/sync/sync_model.h",\n'
           '      "loafer/sync/sync_lan.cc",\n'
           '      "loafer/sync/sync_lan.h",\n'
           '      "loafer/adblock/tracker_warning.cc",\n'
           '      "loafer/adblock/tracker_warning.h",\n'
           '      "loafer/shell/reader.cc",\n'
           '      "loafer/shell/reader.h",\n'
           '      "loafer/shell/recognise.cc",\n'
           '      "loafer/shell/recognise.h",\n'
           '      "loafer/sync/own_themes_sync.cc",\n'
           '      "loafer/sync/own_themes_sync.h",\n'
           '      "loafer/sync/sync_parts.cc",\n'
           '      "loafer/sync/sync_parts.h",\n'
           '      "loafer/sync/sync_service.cc",\n'
           '      "loafer/sync/sync_service.h",\n'
           '      "loafer/sync/sync_service_factory.cc",\n'
           '      "loafer/sync/sync_service_factory.h",\n'
           '      "views/frame/loafer_sidebar_web_view.cc",\n'
           '      "views/frame/loafer_sidebar_web_view.h",\n'
           '      "views/frame/loafer_settings_window.cc",\n'
           '      "views/frame/loafer_settings_window.h",\n')
    add = add.replace('      "', '      "ui/')  # core is a directory up
    print("   " + edit(browser_build, anchor,
                       '      "repost_form_warning_controller.cc",\n' + add +
                       '    ]\n',
                       "browser BUILD.gn: core's sources"))

    # 2c. ...and what they need. The ad and tracker blocker's Rust bridge and
    #     its lists (LOAF-381); sync's device key and password, sealed by the
    #     keyring (LOAF-428).
    anchor = ('    deps += [\n      ":chrome_process_singleton",\n'
              '      ":repost_form_warning_controller",\n')
    print("   " + edit(browser_build, anchor,
                       "    # Loafer: what its files in ui/ need.\n"
                       "    deps += [\n"
                       '      "//chrome/browser/ui/loafer/adblock:adblock_rust",\n'
                       '      "//chrome/browser/ui/loafer/adblock:lists",\n'
                       '      "//chrome/browser/resources/loafer_reader:resources",\n'
                       '      "//components/os_crypt/async/browser",\n'
                       '      "//components/os_crypt/async/common",\n'
                       "    ]\n" + anchor,
                       "browser BUILD.gn: core's deps"))

    # 2d. ...and the WebUI bindings' generated headers before it compiles.
    #     The views (loafer_sidebar_web_view.cc and the hosts) include the
    #     controllers' headers, which include their .mojom.h; core can't
    #     depend on the controllers -- they depend on it -- so nothing ordered
    #     the generation first, and out/Dev only ever compiled with the headers
    #     already there. The 0.5.0 Release, built into an empty out dir,
    #     compiled loafer_sidebar_web_view.cc before loafer_sidebar.mojom.h
    #     existed (2026-10-16). Since M157 upstream's own files that include
    #     Loafer's headers (browser_view.cc and the rest) are in small targets
    #     of their own, so the bindings go where upstream puts generated
    #     headers: browser_generated_files, which every one of them gets
    #     through browser_public_dependencies. They depend on nothing of ui.
    anchor = ('    "//components/webui/chrome_urls/mojom:mojo_bindings",\n'
              '  ]\n')
    print("   " + edit(browser_build, anchor,
                       anchor +
                       "\n"
                       "  # Loafer: the views include the WebUI controllers' headers, and\n"
                       "  # those their generated mojom headers -- generated first.\n"
                       "  if (!is_android) {\n"
                       "    public_deps += [\n"
                       '      "//chrome/browser/ui/webui/loafer_commandbar:mojo_bindings",\n'
                       '      "//chrome/browser/ui/webui/loafer_settings:mojo_bindings",\n'
                       '      "//chrome/browser/ui/webui/loafer_sidebar:mojo_bindings",\n'
                       '      "//chrome/browser/ui/webui/loafer_sitecontrols:mojo_bindings",\n'
                       "    ]\n"
                       "  }\n",
                       "browser BUILD.gn: mojom bindings"))

    # 3a. resources group.
    anchor = '"net_internals:resources",'
    print("   " + edit(root + "/chrome/browser/resources/BUILD.gn",
                       anchor,
                       '"loafer_commandbar:resources",\n    "loafer_history:resources",\n'
                       '    "loafer_reader:resources",\n'
                       '    "loafer_settings:resources",\n'
                       '    "loafer_sidebar:resources",\n'
                       '    "loafer_sitecontrols:resources",\n    "loafer_sync:resources",\n    ' + anchor,
                       "resources/BUILD.gn group"))

    # 3b. output pak.
    anchor = '"$root_gen_dir/chrome/net_internals_resources.pak",'
    print("   " + edit(root + "/chrome/browser/resources/BUILD.gn",
                       anchor,
                       '"$root_gen_dir/chrome/loafer_commandbar_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_history_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_reader_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_settings_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_sidebar_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_sitecontrols_resources.pak",\n    '
                       '"$root_gen_dir/chrome/loafer_sync_resources.pak",\n    ' + anchor,
                       "resources/BUILD.gn pak"))

    # 4. config registration: include + AddWebUIConfig.
    cfg = root + "/chrome/browser/ui/webui/chrome_web_ui_configs.cc"
    anchor = '#include "chrome/browser/ui/webui/commerce/shopping_insights_side_panel_ui.h"'
    print("   " + edit(cfg, anchor,
                       '#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_history/loafer_history_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sync/loafer_sync_ui.h"\n' + anchor,
                       "configs.cc include"))
    anchor = "map.AddWebUIConfig(std::make_unique<ShoppingInsightsSidePanelUIConfig>());"
    print("   " + edit(cfg, anchor,
                       "map.AddWebUIConfig(std::make_unique<LoaferCommandBarUIConfig>());\n  "
                       "map.AddWebUIConfig(std::make_unique<LoaferHistoryUIConfig>());\n  "
                       "map.AddWebUIConfig(std::make_unique<LoaferSettingsUIConfig>());\n  "
                       "map.AddWebUIConfig(std::make_unique<LoaferSidebarUIConfig>());\n  "
                       "map.AddWebUIConfig(std::make_unique<LoaferSiteControlsUIConfig>());\n  "
                       "map.AddWebUIConfig(std::make_unique<LoaferSyncUIConfig>());\n  " + anchor,
                       "configs.cc registration"))
    #    The sync page opens the meeting point's WebSocket (LOAF-428): on the
    #    list of WebUI hosts allowed network requests. With an extension
    #    that uses webRequest installed, every WebSocket goes through its
    #    proxy, which DCHECKs this list -- Connect aborted the Dev build
    #    with Proton Pass in the profile (2026-11-04). The request is still
    #    hidden from extensions, as the list's others are.
    print("   " + edit(root + "/chrome/browser/ui/webui/chrome_web_ui_controller_factory.cc",
                       "      origin.host() == chrome::kChromeUIDrivePickerHostHost;\n",
                       "      origin.host() == chrome::kChromeUIDrivePickerHostHost ||\n"
                       "      // Loafer's sync, to the meeting point (LOAF-428).\n"
                       "      origin.host() == \"loafer-sync\";\n",
                       "the sync page's network requests"))

    # 4b. mojo binder: without this the TS factory.getRemote() never reaches
    #     the browser process -- the page loads and silently gets no data.
    binders = root + "/chrome/browser/chrome_browser_interface_binders_webui.cc"
    anchor = '#include "chrome/browser/ui/webui/actor_internals/actor_internals_ui.h"'
    # Desktop pages only: Android has no top-chrome WebUI (LOAF-426).
    print("   " + edit(binders, anchor,
                       '#if !BUILDFLAG(IS_ANDROID)\n'
                       '#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_history/loafer_history.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_history/loafer_history_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_settings/loafer_settings.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols_ui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sync/loafer_sync.mojom.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sync/loafer_sync_ui.h"\n'
                       '#endif  // !BUILDFLAG(IS_ANDROID)\n' + anchor,
                       "binders include"))
    # At the top of the all-platforms function. M155 removed
    # chrome://chrome-finds-internals, whose binder we anchored on before.
    anchor = ("void PopulateChromeWebUIFrameBindersPartsAllPlatforms(\n"
              "    mojo::BinderMapWithContext<content::RenderFrameHost*>* map,\n"
              "    content::RenderFrameHost* render_frame_host) {\n")
    reg = ("#if !BUILDFLAG(IS_ANDROID)\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_sidebar::mojom::PageHandlerFactory, LoaferSidebarUI>(map);\n\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_commandbar::mojom::PageHandlerFactory, LoaferCommandBarUI>(map);\n\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_sitecontrols::mojom::PageHandlerFactory, LoaferSiteControlsUI>(map);\n\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_settings::mojom::PageHandlerFactory, LoaferSettingsUI>(map);\n\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_history::mojom::PageHandlerFactory, LoaferHistoryUI>(map);\n\n"
           "  RegisterWebUIControllerInterfaceBinder<\n"
           "      loafer_sync::mojom::PageHandlerFactory, LoaferSyncUI>(map);\n"
           "#endif  // !BUILDFLAG(IS_ANDROID)\n\n")
    print("   " + edit(binders, anchor, anchor + reg, "binders registration"))

    # 4c. metrics name allowlist. WebUIContentsWrapperT static_asserts that
    #     T::GetWebUIName() appears in views_metrics::kWebUINameAllowList,
    #     which is GENERATED from a histograms.xml variants block. Alphabetical
    #     slot: after .LensSidePanelUntrusted, before .MakoUntrusted.
    hist = root + "/tools/metrics/histograms/metadata/page/histograms.xml"
    anchor = '  <variant name=".MakoUntrusted"/>'
    print("   " + edit(hist, anchor,
                       '  <variant name=".LoaferCommandBar"/>\n'
                       '  <variant name=".LoaferSettings"/>\n'
                       '  <variant name=".LoaferSidebar"/>\n'
                       '  <variant name=".LoaferSiteControls"/>\n' + anchor,
                       "webui name allowlist"))

    # 5. resource IDs. The spec is ORDER-SENSITIVE: grit's assigner requires
    #    start IDs to ascend in file order and fails with "Cannot jump to
    #    unvisited" otherwise -- learned by placing 11930 before an entry at
    #    4360. So the entry goes where an 11930 belongs: immediately before
    #    the end-of-file placeholder at 12000, after every real allocation
    #    (highest is ~10140).
    spec = root + "/tools/gritsettings/resource_ids.spec"
    anchor = '  "<(SHARED_INTERMEDIATE_DIR)/THIS_IS_A_PLACEHOLDER.grd": {'
    #    The command bar's holds the quick start too, with its search
    #    engines' icons (LOAF-181) and the ready-made sites' (LOAF-573):
    #    80, first, in the free run above Chromium's last range (~10240),
    #    as the run from 11900 is full.
    #    The reader view's scripts (LOAF-600) go right after, the history
    #    page's (LOAF-283) next.
    block = ('  # Loafer.\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_commandbar/resources.grd": {\n'
             '    "META": {"sizes": {"includes": [80]}},\n'
             '    "includes": [11800],\n'
             '  },\n'
             '  "chrome/browser/resources/loafer_reader/loafer_reader_resources.grd": {\n'
             '    "includes": [11880],\n'
             '  },\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_history/resources.grd": {\n'
             '    "META": {"sizes": {"includes": [10]}},\n'
             '    "includes": [11900],\n'
             '  },\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_sync/resources.grd": {\n'
             '    "META": {"sizes": {"includes": [10]}},\n'
             '    "includes": [11910],\n'
             '  },\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_sitecontrols/resources.grd": {\n'
             '    "META": {"sizes": {"includes": [10]}},\n'
             '    "includes": [11920],\n'
             '  },\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_sidebar/resources.grd": {\n'
             '    "META": {"sizes": {"includes": [10]}},\n'
             '    "includes": [11930],\n'
             '  },\n'
             '  "<(SHARED_INTERMEDIATE_DIR)/chrome/browser/resources/'
             'loafer_settings/resources.grd": {\n'
             '    # A file a group: room for them all, up to the 12000 marker.\n'
             '    "META": {"sizes": {"includes": [40]}},\n'
             '    "includes": [11960],\n'
             '  },\n\n')
    print("   " + edit(spec, anchor, block + anchor, "resource_ids.spec"))

    # --- SpacesService wiring ---------------------------------------------
    # 6. profile prefs.
    prefs = root + "/chrome/browser/prefs/browser_prefs.cc"
    print("   " + edit(prefs, '#include "chrome/browser/ui/tabs/pinned_tab_codec.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#include "chrome/browser/ui/tabs/pinned_tab_codec.h"\n',
                       "browser_prefs include"))
    print("   " + edit(prefs, "  PinnedTabCodec::RegisterProfilePrefs(registry);\n",
                       "  PinnedTabCodec::RegisterProfilePrefs(registry);\n"
                       "  loafer::SpacesService::RegisterProfilePrefs(registry);\n",
                       "browser_prefs registration"))

    # 7. keyed-service factory, built with the profile.
    parts = root + "/chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc"
    print("   " + edit(parts, '#include "chrome/browser/ui/tabs/pinned_tab_service_factory.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n'
                       '#include "chrome/browser/ui/tabs/pinned_tab_service_factory.h"\n',
                       "factories include"))
    print("   " + edit(parts, "  PinnedTabServiceFactory::GetInstance();\n",
                       "  PinnedTabServiceFactory::GetInstance();\n"
                       "  loafer::SpacesServiceFactory::GetInstance();\n",
                       "factories registration"))
    #    and the ad blocker's lists (LOAF-381), loading on a worker from here,
    #    before the first profile and its first page.
    print("   " + edit(parts, '#include "chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.h"\n',
                       '#include "chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.h"\n'
                       '\n'
                       '#include "chrome/browser/ui/loafer/adblock/adblock_service.h"\n',
                       "adblock include"))
    #    On every platform (Android too, LMOB-6), just past the desktop block.
    print("   " + edit(parts, "  PlatformNotificationServiceFactory::GetInstance();\n",
                       "  loafer::adblock::Service::Get().Prewarm();\n"
                       "  PlatformNotificationServiceFactory::GetInstance();\n",
                       "adblock lists at start"))
    #    sync between devices (LOAF-428): made with the profile, so a set-up
    #    sync connects at start.
    print("   " + edit(parts, '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n'
                       '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-428)\n'
                       '#include "chrome/browser/ui/loafer/certs/cancelled_certs.h"\n'
                       '#include "chrome/browser/ui/loafer/sync/sync_service_factory.h"\n'
                       '#include "chrome/browser/ui/loafer/update/update_service.h"\n'
                       '#endif\n',
                       "sync factory include"))
    print("   " + edit(parts, "  loafer::adblock::Service::Get().Prewarm();\n",
                       "  loafer::adblock::Service::Get().Prewarm();\n"
                       "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-428)\n"
                       "  loafer::sync::SyncServiceFactory::GetInstance();\n"
                       "  // Loafer's own updates (LOAF-498): Windows', and a check's.\n"
                       "  loafer::update::UpdateService::Get().Start();\n"
                       "  // Sites whose certificate was cancelled (LOAF-614): the kept\n"
                       "  // list, before the first page asks.\n"
                       "  loafer::certs::CancelledCerts::Get().Start();\n"
                       "#endif\n",
                       "sync factory"))

    # 8. session restore: read the space/folder tag back onto the tab, next to
    #    the two upstream consumers of tab extra data.
    restore = root + "/chrome/browser/ui/browser_tabrestore.cc"
    print("   " + edit(restore, '#include "chrome/browser/ui/send_tab_to_self/send_tab_to_self_activation_tracker.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#include "chrome/browser/ui/send_tab_to_self/send_tab_to_self_activation_tracker.h"\n',
                       "tabrestore include"))
    print("   " + edit(restore,
                       "  send_tab_to_self::SendTabToSelfActivationTracker::RestoreFromExtraData(\n"
                       "      web_contents.get(), extra_data);\n",
                       "  send_tab_to_self::SendTabToSelfActivationTracker::RestoreFromExtraData(\n"
                       "      web_contents.get(), extra_data);\n"
                       "  loafer::SpacesService::RestoreFromExtraData(web_contents.get(), extra_data);\n",
                       "tabrestore hook"))
    # LOAF-301: a tab of a space with its own profile comes back in that
    # profile's storage -- after a restart and with Ctrl+Shift+T alike.
    print("   " + edit(restore, '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       "tabrestore storage include"))
    print("   " + edit(restore,
                       "  create_params.last_active_time = last_active_time;\n"
                       "  std::unique_ptr<WebContents> web_contents =\n"
                       "      WebContents::CreateWithSessionStorage(create_params,\n",
                       "  create_params.last_active_time = last_active_time;\n"
                       "  // Loafer (LOAF-301): back in its space's profile's storage.\n"
                       "  if (!navigations.empty()) {\n"
                       "    const size_t shown =\n"
                       "        selected_navigation >= 0 &&\n"
                       "                static_cast<size_t>(selected_navigation) < navigations.size()\n"
                       "            ? static_cast<size_t>(selected_navigation)\n"
                       "            : navigations.size() - 1;\n"
                       "    if (scoped_refptr<content::SiteInstance> space =\n"
                       "            loafer::SiteInstanceForRestoredTab(\n"
                       "                browser->GetProfile(), extra_data,\n"
                       "                navigations[shown].virtual_url())) {\n"
                       "      create_params.site_instance = std::move(space);\n"
                       "    }\n"
                       "  }\n"
                       "  std::unique_ptr<WebContents> web_contents =\n"
                       "      WebContents::CreateWithSessionStorage(create_params,\n",
                       "tabrestore storage"))

    # 8b. a space's profile's storage (LOAF-301): a new tab opens in it, and a
    #     page the browser opens in a tab of another storage -- typed into an
    #     empty tab of a space with its own profile -- swaps in a tab that is.
    nav = root + "/chrome/browser/ui/navigator/browser_navigator.cc"
    print("   " + edit(nav, '#include "chrome/browser/tab_contents/tab_util.h"\n',
                       '#include "chrome/browser/tab_contents/tab_util.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n',
                       "navigator include"))
    print("   " + edit(nav,
                       "      params.opener ? params.opener->GetSiteInstance()\n"
                       "                    : tab_util::GetSiteInstanceForNewTab(\n"
                       "                          params.browser->GetProfile(), url);\n",
                       "      params.opener ? params.opener->GetSiteInstance()\n"
                       "                    : tab_util::GetSiteInstanceForNewTab(\n"
                       "                          params.browser->GetProfile(), url);\n"
                       "  // Loafer (LOAF-301): in its space's profile's storage, if that isn't\n"
                       "  // the default. An opener's tab is already in its own.\n"
                       "  if (!params.opener) {\n"
                       "    if (scoped_refptr<content::SiteInstance> space =\n"
                       "            loafer::SiteInstanceForNewTab(params.browser,\n"
                       "                                          params.source_contents, url)) {\n"
                       "      initial_site_instance_for_new_contents = std::move(space);\n"
                       "    }\n"
                       "  }\n",
                       "navigator new tab storage"))
    # M159 nested this branch one level deeper (8 spaces, was 6).
    swap_anchor = ("DCHECK(params->source_contents);\n"
                   "{i}contents_to_navigate_or_insert = params->source_contents;\n")
    nav_src = open(nav, encoding="utf-8").read()
    ind = "        " if "        " + swap_anchor.format(i="        ") in nav_src \
        else "      "
    swap_block = (
        "// Loafer (LOAF-301): a tab's storage can't change. A page the\n"
        "// browser opens in a tab of another space profile's goes in a\n"
        "// new tab in its place, which is then the one navigated.\n"
        "if (!params->is_renderer_initiated &&\n"
        "    loafer::NeedsOtherStorage(params->browser,\n"
        "                              contents_to_navigate_or_insert,\n"
        "                              params->url)) {\n"
        "  if (content::WebContents* swapped = loafer::SwapForStorage(\n"
        "          params->browser, contents_to_navigate_or_insert,\n"
        "          params->url)) {\n"
        "    contents_to_navigate_or_insert = swapped;\n"
        "    params->source_contents = swapped;\n"
        "  }\n"
        "}\n")
    swap_block = "".join(ind + l + "\n" for l in swap_block.splitlines())
    print("   " + edit(nav,
                       ind + swap_anchor.format(i=ind),
                       ind + swap_anchor.format(i=ind) + swap_block,
                       "navigator storage swap"))

    # 8b1. LOAF-679: incognito_allowed_url.cc includes product_scheme.h.
    print("   " + edit(root + "/chrome/browser/ui/BUILD.gn",
                       '    "//components/password_manager/content/common",\n'
                       '    "//components/signin/public/base",\n'
                       '    "//url",\n'
                       '  ]\n'
                       '  if (is_chromeos) {\n'
                       '    deps += [ "//ash/constants" ]\n',
                       '    "//components/password_manager/content/common",\n'
                       '    "//components/signin/public/base",\n'
                       '    "//components/url_formatter",\n'
                       '    "//url",\n'
                       '  ]\n'
                       '  if (is_chromeos) {\n'
                       '    deps += [ "//ash/constants" ]\n',
                       "ui/BUILD.gn: incognito_allowed_url's dep"))

    # 8b2. LOAF-681: a download asked for again (Retry) in the storage it was
    #      first asked for in, whichever page asks. Chromium takes it from the
    #      page: the sidebar's, the default one.
    dup = root + "/components/download/public/common/download_url_parameters.h"
    print("   " + edit(dup,
                       "  void set_has_user_gesture(bool has_user_gesture) {\n",
                       "  // Loafer (LOAF-681): another download's embedder data, for its storage.\n"
                       "  void set_loafer_embedder_download_data(const std::string& data) {\n"
                       "    loafer_embedder_download_data_ = data;\n"
                       "  }\n"
                       "  const std::string& loafer_embedder_download_data() const {\n"
                       "    return loafer_embedder_download_data_;\n"
                       "  }\n"
                       "\n"
                       "  void set_has_user_gesture(bool has_user_gesture) {\n",
                       "download parameters: storage"))
    print("   " + edit(dup,
                       "  bool has_user_gesture_;\n",
                       "  bool has_user_gesture_;\n"
                       "  std::string loafer_embedder_download_data_;\n",
                       "download parameters: its member"))
    dmi = root + "/content/browser/download/download_manager_impl.cc"
    print("   " + edit(dmi,
                       "  BeginDownloadInternal(std::move(params), std::move(blob_url_loader_factory),\n"
                       "                        /*is_new_download=*/true,\n"
                       "                        /*serialized_embedder_download_data=*/std::string());\n",
                       "  // Loafer (LOAF-681): a Retry names the storage; else the page's.\n"
                       "  const std::string loafer_data = params->loafer_embedder_download_data();\n"
                       "  BeginDownloadInternal(std::move(params), std::move(blob_url_loader_factory),\n"
                       "                        /*is_new_download=*/true, loafer_data);\n",
                       "download manager: a retry's storage"))

    # 8c. LOAF-301: a tab Chromium unloads (memory saver, Loafer's own after a
    #     space's been away) is replaced by an empty one -- in the default
    #     storage, so a space profile's tab came back signed in as the default.
    #     The replacement now has the storage the tab's pages were in.
    tlu = root + "/chrome/browser/resource_coordinator/tab_lifecycle_unit.cc"
    print("   " + edit(tlu, '#include "chrome/browser/ui/recently_audible_helper.h"\n',
                       '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n'
                       '#include "chrome/browser/ui/recently_audible_helper.h"\n',
                       "unload: include"))
    print("   " + edit(tlu,
                       "  content::WebContents::CreateParams create_params(tab_strip_model_->profile());\n"
                       "  // TODO(fdoray): Consider setting |initially_hidden| to true when the tab is\n",
                       "  content::WebContents::CreateParams create_params(tab_strip_model_->profile());\n"
                       "  // Loafer (LOAF-301): in the storage its pages were in, a space's\n"
                       "  // profile's, or it would come back signed in as the default.\n"
                       "  create_params.site_instance = loafer::SiteInstanceForReplacing(old_contents);\n"
                       "  // TODO(fdoray): Consider setting |initially_hidden| to true when the tab is\n",
                       "unload: keep a space profile's storage"))

    # 8d. The session file rewritten whole keeps a tab's space, pin, name and
    #     order: the rebuild wrote only what Chromium knows of a tab, so every
    #     tag not written since was lost and the tab came back without its
    #     space -- and, with LOAF-301, in the default's storage.
    ssb = root + "/chrome/browser/sessions/session_service_base.cc"
    print("   " + edit(ssb, '#include "chrome/browser/ui/browser_window.h"\n',
                       '#include "chrome/browser/ui/browser_window.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       "session rebuild: include"))
    print("   " + edit(ssb,
                       "  if (is_pinned) {\n"
                       "    command_storage_manager()->AppendRebuildCommand(\n"
                       "        sessions::CreatePinnedStateCommand(session_id, true));\n"
                       "  }\n",
                       "  if (is_pinned) {\n"
                       "    command_storage_manager()->AppendRebuildCommand(\n"
                       "        sessions::CreatePinnedStateCommand(session_id, true));\n"
                       "  }\n"
                       "\n"
                       "  // Loafer: the tab's space, pin, name and order, which a rebuild\n"
                       "  // dropped (LOAF-301).\n"
                       "  for (const auto& [key, value] :\n"
                       "       loafer::SpacesService::SessionExtraData(tab)) {\n"
                       "    command_storage_manager()->AppendRebuildCommand(\n"
                       "        sessions::CreateAddTabExtraDataCommand(session_id, key, value));\n"
                       "  }\n",
                       "session rebuild: Loafer's tab tags"))

    # 8d2. A closed tab in Ctrl+Shift+T keeps its space, pin, name and order
    #      (LOAF-502): TabRestoreService takes a closed tab's extra data from
    #      the live tab context, which upstream fills with Glic's and
    #      contextual tasks' alone, so the tab came back untagged -- a pin's
    #      tab as a loose tab in Today, in whatever space was on screen.
    #      browser_tabrestore.cc's hook (8.) already reads them back.
    ltc = root + "/chrome/browser/ui/browser_live_tab_context.cc"
    print("   " + edit(ltc, '#include "chrome/browser/ui/browser_window.h"\n',
                       '#include "chrome/browser/ui/browser_window.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       "tab restore: include"))
    print("   " + edit(ltc,
                       "  glic::PopulateGlicExtraData(tab, &extra_data);\n",
                       "  glic::PopulateGlicExtraData(tab, &extra_data);\n"
                       "  // Loafer (LOAF-502): the tab's space, pin, name and order, as the\n"
                       "  // session keeps them.\n"
                       "  for (const auto& [key, value] :\n"
                       "       loafer::SpacesService::SessionExtraData(tab->GetContents())) {\n"
                       "    extra_data[key] = value;\n"
                       "  }\n",
                       "tab restore: Loafer's tab tags"))

    # 8e. Clearing browsing data reaches each space profile's storage too
    #     (LOAF-301): Chromium's clearing only ever cleared the default one.
    cbdr = root + "/chrome/browser/browsing_data/chrome_browsing_data_remover_delegate.cc"
    print("   " + edit(cbdr, '#include "chrome/browser/browsing_data/chrome_browsing_data_remover_delegate.h"\n',
                       '#include "chrome/browser/browsing_data/chrome_browsing_data_remover_delegate.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n',
                       "clearing: include"))
    print("   " + edit(cbdr,
                       '  TRACE_EVENT0("browsing_data",\n'
                       '               "ChromeBrowsingDataRemoverDelegate::RemoveEmbedderData");\n',
                       '  TRACE_EVENT0("browsing_data",\n'
                       '               "ChromeBrowsingDataRemoverDelegate::RemoveEmbedderData");\n'
                       "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
                       "  // Loafer (LOAF-301): the same from each space profile's storage.\n"
                       "  loafer::ClearSpaceStorages(profile_, delete_begin, delete_end, remove_mask,\n"
                       "                             filter_builder, origin_type_mask);\n"
                       "#endif\n",
                       "clearing: space profiles' storage"))

    # 9. commands: next/previous space. Ids in the 349xx block (unused).
    ids = root + "/chrome/app/chrome_command_ids.h"
    print("   " + edit(ids, "#define IDC_MOVE_TAB_PREVIOUS           34033\n",
                       "#define IDC_MOVE_TAB_PREVIOUS           34033\n"
                       "// Loafer spaces.\n"
                       "#define IDC_LOAFER_NEXT_SPACE           34990\n"
                       "#define IDC_LOAFER_PREVIOUS_SPACE       34991\n"
                       "#define IDC_LOAFER_COMMAND_BAR          34992\n"
                       "#define IDC_LOAFER_TOGGLE_TOOLBAR       34993\n"
                       "#define IDC_LOAFER_TOGGLE_SIDEBAR       34994\n"
                       "// Loafer's Arc keys (LOAF-186), in the free block below its others.\n"
                       "#define IDC_LOAFER_SELECT_SPACE_1       34970\n"
                       "#define IDC_LOAFER_SELECT_SPACE_2       34971\n"
                       "#define IDC_LOAFER_SELECT_SPACE_3       34972\n"
                       "#define IDC_LOAFER_SELECT_SPACE_4       34973\n"
                       "#define IDC_LOAFER_SELECT_SPACE_5       34974\n"
                       "#define IDC_LOAFER_SELECT_SPACE_6       34975\n"
                       "#define IDC_LOAFER_SELECT_SPACE_7       34976\n"
                       "#define IDC_LOAFER_SELECT_SPACE_8       34977\n"
                       "#define IDC_LOAFER_SELECT_SPACE_9       34978\n"
                       "#define IDC_LOAFER_TOGGLE_PIN           34979\n"
                       "#define IDC_LOAFER_CLEAR_SPACE          34980\n"
                       "#define IDC_LOAFER_CLOSE_SPLIT          34981\n"
                       "#define IDC_LOAFER_FOCUS_SPLIT_1        34982\n"
                       "#define IDC_LOAFER_FOCUS_SPLIT_2        34983\n"
                       "// Picture in picture on purpose (LOAF-390).\n"
                       "#define IDC_LOAFER_PICTURE_IN_PICTURE   34984\n"
                       "// Screenshots of the page (LOAF-395).\n"
                       "#define IDC_LOAFER_SCREENSHOT           34985\n"
                       "#define IDC_LOAFER_SCREENSHOT_FULL_PAGE 34986\n"
                       "// Unloading tabs on demand (LOAF-401); no default keys.\n"
                       "#define IDC_LOAFER_UNLOAD_OTHER_TABS    34987\n"
                       "#define IDC_LOAFER_UNLOAD_SPACE         34988\n"
                       "// Links from other apps' small window (LOAF-504): an empty one, and\n"
                       "// its page into the main window. Outside the space loop's range.\n"
                       "#define IDC_LOAFER_NEW_LINK_WINDOW      34989\n"
                       "#define IDC_LOAFER_OPEN_IN_MAIN_WINDOW  34969\n"
                       "// Loafer's own updates (LOAF-498); no default keys.\n"
                       "#define IDC_LOAFER_CHECK_FOR_UPDATES    34968\n"
                       "#define IDC_LOAFER_RESTART_TO_UPDATE    34967\n"
                       "// The reader view (LOAF-600); no default key.\n"
                       "#define IDC_LOAFER_READER_VIEW          34966\n",
                       "command ids"))
    # Windows' window menu, as Windows has it (LOAF-471): right-clicking the
    # caption strip showed Chromium's horizontal-tab-strip items inserted on
    # top of it (show tabs horizontally, collapse, name window...). Nothing
    # is inserted, nor the separator after it. Chromium's simplified menu,
    # off by default, replaces Windows' and is left as upstream builds it.
    smb = root + "/chrome/browser/ui/views/frame/system_menu_model_builder.cc"
    print("   " + edit(smb, "  // On Windows we put the menu items in the system menu (not at the end). Doing\n"
                            "  // this necessitates adding a trailing separator.\n"
                            "  if (!features::IsMenuSimplificationEnabled()) {\n",
                       "  // On Windows we put the menu items in the system menu (not at the end). Doing\n"
                       "  // this necessitates adding a trailing separator.\n"
                       "  // Loafer (LOAF-471): none, as nothing is put there.\n"
                       "  if (!features::IsMenuSimplificationEnabled() && model->GetItemCount()) {\n",
                       "window menu: no lone separator"))
    print("   " + edit(smb, "void SystemMenuModelBuilder::BuildMenu(ui::SimpleMenuModel* model) {\n",
                       "void SystemMenuModelBuilder::BuildMenu(ui::SimpleMenuModel* model) {\n"
                       "#if BUILDFLAG(IS_WIN)\n"
                       "  // Loafer (LOAF-471): Windows' own window menu, nothing added to it.\n"
                       "  // There's no tab strip to show, collapse or name.\n"
                       "  if (!features::IsMenuSimplificationEnabled()) {\n"
                       "    return;\n"
                       "  }\n"
                       "#endif\n",
                       "window menu: Windows' own"))
    # The page menu's "Save as..." label (LOAF-478): Chromium hard-codes
    # Ctrl+S beside it, which is the sidebar here. It asks the browser's
    # table instead, as the same menu does for full screen, so it shows
    # Save page's own key and follows a person's binding.
    ctx = root + "/chrome/browser/ui/views/renderer_context_menu/render_view_context_menu_views.cc"
    print("   " + edit(ctx, "    case IDC_CONTENT_CONTEXT_SAVEPLUGINAS:\n"
                            "    case IDC_SAVE_PAGE:\n"
                            "      *accel = ui::Accelerator(ui::VKEY_S, ui::EF_CONTROL_DOWN);\n"
                            "      return true;\n",
                       "    case IDC_CONTENT_CONTEXT_SAVEPLUGINAS:\n"
                       "    case IDC_SAVE_PAGE: {\n"
                       "      // Loafer (LOAF-478): Ctrl+S is the sidebar; Save page's own key.\n"
                       "      ui::AcceleratorProvider* accelerator_provider =\n"
                       "          GetBrowserAcceleratorProvider();\n"
                       "      return accelerator_provider &&\n"
                       "             accelerator_provider->GetAcceleratorForCommandId(\n"
                       "                 IDC_SAVE_PAGE, accel);\n"
                       "    }\n",
                       "page menu: Save as's key"))
    accel = root + "/chrome/browser/ui/accelerator_table.cc"
    print("   " + edit(accel, "    {ui::VKEY_S, ui::EF_PLATFORM_ACCELERATOR, IDC_SAVE_PAGE},\n",
                       "    // Loafer's defaults are Arc for Windows' keys (LOAF-186,\n"
                       "    // 2026-09-29): Ctrl+S shows and hides the sidebar; Save Page stays on\n"
                       "    // Ctrl+Alt+S, where it went when Ctrl+S cycled spaces (2026-09-02).\n"
                       "    // Every one is rebindable (Settings > Shortcuts).\n"
                       "    {ui::VKEY_S, ui::EF_PLATFORM_ACCELERATOR, IDC_LOAFER_TOGGLE_SIDEBAR},\n"
                       "    // Ctrl+, Settings, as Arc's (LOAF-190).\n"
                       "    {ui::VKEY_OEM_COMMA, ui::EF_PLATFORM_ACCELERATOR, IDC_OPTIONS},\n"
                       "#if BUILDFLAG(IS_WIN)\n"
                       "    // Windows: Ctrl+Alt is AltGr, so Alt+Shift+S (LOAF-478).\n"
                       "    {ui::VKEY_S, ui::EF_SHIFT_DOWN | ui::EF_ALT_DOWN, IDC_SAVE_PAGE},\n"
                       "#else\n"
                       "    {ui::VKEY_S, ui::EF_ALT_DOWN | ui::EF_PLATFORM_ACCELERATOR, IDC_SAVE_PAGE},\n"
                       "#endif\n"
                       "    // Spaces: Ctrl+Alt+Right / Left the next and previous, Alt+1..9 one\n"
                       "    // by its place (Chromium's Linux-only Alt+digit tab keys give way;\n"
                       "    // Ctrl+1..9 still pick tabs).\n"
                       "    {ui::VKEY_RIGHT, ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_LOAFER_NEXT_SPACE},\n"
                       "    {ui::VKEY_LEFT, ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_LOAFER_PREVIOUS_SPACE},\n"
                       "    {ui::VKEY_1, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_1},\n"
                       "    {ui::VKEY_2, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_2},\n"
                       "    {ui::VKEY_3, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_3},\n"
                       "    {ui::VKEY_4, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_4},\n"
                       "    {ui::VKEY_5, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_5},\n"
                       "    {ui::VKEY_6, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_6},\n"
                       "    {ui::VKEY_7, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_7},\n"
                       "    {ui::VKEY_8, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_8},\n"
                       "    {ui::VKEY_9, ui::EF_ALT_DOWN, IDC_LOAFER_SELECT_SPACE_9},\n"
                       "    // Down and up the space's tabs, beside Ctrl+PgDn / PgUp.\n"
                       "    {ui::VKEY_DOWN, ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_SELECT_NEXT_TAB},\n"
                       "    {ui::VKEY_UP, ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_SELECT_PREVIOUS_TAB},\n"
                       "    // Pin / unpin (Chromium's bookmark key: Loafer keeps pages as pins),\n"
                       "    // clear the space's unpinned tabs, and split view's close and halves.\n"
                       "    {ui::VKEY_D, ui::EF_PLATFORM_ACCELERATOR, IDC_LOAFER_TOGGLE_PIN},\n"
                       "    {ui::VKEY_K, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_LOAFER_CLEAR_SPACE},\n"
                       "    {ui::VKEY_W, ui::EF_SHIFT_DOWN | ui::EF_ALT_DOWN, IDC_LOAFER_CLOSE_SPLIT},\n"
                       "    {ui::VKEY_1, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_LOAFER_FOCUS_SPLIT_1},\n"
                       "    {ui::VKEY_2, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_LOAFER_FOCUS_SPLIT_2},\n"
                       "    // The video on screen out into picture in picture, and back\n"
                       "    // (LOAF-390). Alt+P was free.\n"
                       "    {ui::VKEY_P, ui::EF_ALT_DOWN, IDC_LOAFER_PICTURE_IN_PICTURE},\n"
                       "    // A screenshot of the page as shown (LOAF-395); the full page's\n"
                       "    // has no default key. Ctrl+Shift+S was free.\n"
                       "    {ui::VKEY_S, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_LOAFER_SCREENSHOT},\n"
                       "    // The reader view and back (LOAF-600), Edge's key for its own; F9\n"
                       "    // was free. A page that uses F9 itself keeps it.\n"
                       "    {ui::VKEY_F9, ui::EF_NONE, IDC_LOAFER_READER_VIEW},\n"
                       "    // An empty small window (LOAF-504). Ctrl+Alt+N is ChromeOS's\n"
                       "    // alone upstream; on Windows Ctrl+Alt is AltGr and Alt+Shift+N\n"
                       "    // split view, so Alt+Shift+L there.\n"
                       "#if BUILDFLAG(IS_WIN)\n"
                       "    {ui::VKEY_L, ui::EF_SHIFT_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_LOAFER_NEW_LINK_WINDOW},\n"
                       "#else\n"
                       "    {ui::VKEY_N, ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN,\n"
                       "     IDC_LOAFER_NEW_LINK_WINDOW},\n"
                       "#endif\n",
                       "accelerators"))
    print("   " + edit(accel, "    {ui::VKEY_L, ui::EF_PLATFORM_ACCELERATOR, IDC_FOCUS_LOCATION},\n",
                       "    // Loafer: Ctrl+L opens the floating command bar. The native\n"
                       "    // omnibox keeps Alt+D / F6 until the toolbar goes away.\n"
                       "    {ui::VKEY_L, ui::EF_PLATFORM_ACCELERATOR, IDC_LOAFER_COMMAND_BAR},\n"
                       "    // Loafer: Chromium's toolbar stays hidden -- the sidebar and the\n"
                       "    // command bar do its work -- so it has no key of its own (LOAF-191,\n"
                       "    // 2026-09-29; it was Alt+T). Its command can still be given\n"
                       "    // one in Settings > Shortcuts.\n",
                       "accelerator Ctrl+L"))
    # The keys Arc's take over (LOAF-186): Chromium's bookmark on Ctrl+D (no
    # default any more; still bindable), its Linux-only Alt+1..9 tab keys,
    # and Alt+Shift+W, "close tab group" -- Loafer uses no tab groups.
    # (Each removal leaves a comment: edit() takes text already there for
    # done, and an empty replacement is always there.)
    print("   " + edit(accel, "    {ui::VKEY_D, ui::EF_PLATFORM_ACCELERATOR, IDC_BOOKMARK_THIS_TAB},\n",
                       "    // Loafer (LOAF-186): Ctrl+D pins; bookmarking has no default key.\n",
                       "accelerator: Ctrl+D off bookmarking"))
    # 158 moved them into a table of their own, Linux and Android's: off
    # on Linux, kept on Android (the phone's keyboard). Emptied instead, the
    # table would be a zero-length array.
    print("   " + edit(accel, "#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_ANDROID)\n"
                              "constexpr AcceleratorMapping kAltTabSelectAcceleratorMap[] = {\n",
                       "// Loafer (LOAF-186): on Linux, Alt+1..9 pick spaces, not tabs.\n"
                       "#if BUILDFLAG(IS_ANDROID)\n"
                       "constexpr AcceleratorMapping kAltTabSelectAcceleratorMap[] = {\n",
                       "accelerators: Alt+1..9 off tabs"))
    print("   " + edit(accel, "#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_ANDROID)\n"
                              "        kAltTabSelectAcceleratorMap,\n",
                       "#if BUILDFLAG(IS_ANDROID)  // Loafer (LOAF-186): not on Linux\n"
                       "        kAltTabSelectAcceleratorMap,\n",
                       "accelerators: Alt+1..9 table off on Linux"))
    print("   " + edit(accel, "    {ui::VKEY_W, ui::EF_SHIFT_DOWN | ui::EF_ALT_DOWN, IDC_CLOSE_TAB_GROUP},\n",
                       "    // Loafer (LOAF-186): Alt+Shift+W closes a split, not a tab group.\n",
                       "accelerator: Alt+Shift+W off tab groups"))
    ctl = root + "/chrome/browser/ui/browser_command_controller.cc"
    print("   " + edit(ctl, '#include "chrome/browser/ui/browser_commands.h"\n',
                       '#include "chrome/browser/ui/browser_commands.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/link_window.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/pip_toggle.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/reader.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/screenshot.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n'
                       '#include "chrome/browser/ui/loafer/update/update_service.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n',
                       "command controller include"))
    # Ctrl+J and the menu's Downloads open the sidebar's downloads sheet, not
    # chrome://downloads (2026-09-29, LOAF-83), and shut it again. A
    # hidden sidebar peeks out for it, held while the sheet is open. The page
    # stays, reachable by its address only; a window without the sidebar
    # keeps it.
    # Loafer's Settings page reaches the browser as Chromium's settings and
    # extensions pages do (LOAF-190, LOAF-191, LOAF-193): settingsPrivate for
    # prefs, developerPrivate and management for extensions.
    feats = root + "/chrome/common/extensions/api/_api_features.json"
    print("   " + edit(feats, '      "chrome://os-settings/*",\n'
                              '      "chrome://settings/*",\n'
                              '      "chrome://password-manager/*"\n',
                       '      "chrome://os-settings/*",\n'
                       '      "chrome://settings/*",\n'
                       '      "chrome://password-manager/*",\n'
                       '      "chrome://loafer-settings.top-chrome/*"\n',
                       "settingsPrivate for Loafer's Settings"))
    print("   " + edit(feats, '    "matches": ["chrome://extensions/*"]\n'
                              '  }],\n'
                              '  // All devtools APIs are implemented by hand, so don\'t compile them.\n',
                       '    "matches": ["chrome://extensions/*",\n'
                       '                "chrome://loafer-settings.top-chrome/*"]\n'
                       '  }],\n'
                       '  // All devtools APIs are implemented by hand, so don\'t compile them.\n',
                       "developerPrivate for Loafer's Settings"))
    print("   " + edit(root + "/extensions/common/api/_api_features.json",
                       '  "management": [{\n'
                       '    "dependencies": ["permission:management"],\n'
                       '    "contexts": ["privileged_extension"],\n'
                       '    "default_parent": true\n'
                       '  }, {\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": [\n'
                       '      "chrome://extensions/*",\n'
                       '      "chrome://settings/*"\n',
                       '  "management": [{\n'
                       '    "dependencies": ["permission:management"],\n'
                       '    "contexts": ["privileged_extension"],\n'
                       '    "default_parent": true\n'
                       '  }, {\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": [\n'
                       '      "chrome://extensions/*",\n'
                       '      "chrome://settings/*",\n'
                       '      "chrome://loafer-settings.top-chrome/*"\n',
                       "management for Loafer's Settings"))
    # The Languages group (LOAF-270): the languages sites are asked for, spell
    # check's dictionaries and words, as Chromium's languages page reaches them.
    print("   " + edit(feats, '  "languageSettingsPrivate": [{\n'
                              '    "dependencies": ["permission:languageSettingsPrivate"],\n'
                              '    "contexts": ["privileged_extension"],\n'
                              '    "default_parent": true\n'
                              '  }, {\n'
                              '    "channel": "stable",\n'
                              '    "contexts": ["webui"],\n'
                              '    "matches": [\n'
                              '      // TODO(maybelle): Audit and remove chrome://settings or\n'
                              '      // chrome://os-settings as appropriate\n'
                              '      "chrome://os-settings/*",\n'
                              '      "chrome://settings/*"\n',
                       '  "languageSettingsPrivate": [{\n'
                       '    "dependencies": ["permission:languageSettingsPrivate"],\n'
                       '    "contexts": ["privileged_extension"],\n'
                       '    "default_parent": true\n'
                       '  }, {\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": [\n'
                       '      // TODO(maybelle): Audit and remove chrome://settings or\n'
                       '      // chrome://os-settings as appropriate\n'
                       '      "chrome://os-settings/*",\n'
                       '      "chrome://settings/*",\n'
                       '      "chrome://loafer-settings.top-chrome/*"\n',
                       "languageSettingsPrivate for Loafer's Settings"))
    # M156 gave two of its functions entries of their own, for the Lens
    # overlay, and a function's own entry is the only one asked: without
    # Loafer's Settings in them, getLanguageList failed there, and with it
    # the whole Languages group.
    for fn in ("getLanguageList", "getTranslateTargetLanguage"):
        print("   " + edit(feats, f'  "languageSettingsPrivate.{fn}": [{{\n'
                                  '    "contexts": ["privileged_extension"]\n'
                                  '  }, {\n'
                                  '    "channel": "stable",\n'
                                  '    "contexts": ["webui"],\n'
                                  '    "dependencies": [],\n'
                                  '    "matches": [\n'
                                  '      "chrome://os-settings/*",\n'
                                  '      "chrome://settings/*"\n',
                           f'  "languageSettingsPrivate.{fn}": [{{\n'
                           '    "contexts": ["privileged_extension"]\n'
                           '  }, {\n'
                           '    "channel": "stable",\n'
                           '    "contexts": ["webui"],\n'
                           '    "dependencies": [],\n'
                           '    "matches": [\n'
                           '      "chrome://os-settings/*",\n'
                           '      "chrome://settings/*",\n'
                           '      "chrome://loafer-settings.top-chrome/*"\n',
                           f"languageSettingsPrivate.{fn} for Loafer's Settings"))

    # The Autofill group (LOAF-272 part C): saved addresses, as Chromium's
    # autofill page reaches them.
    print("   " + edit(feats, '  "autofillPrivate": [{\n'
                              '    "dependencies": ["permission:autofillPrivate"],\n'
                              '    "contexts": ["privileged_extension"]\n'
                              '  }, {\n'
                              '    "channel": "stable",\n'
                              '    "contexts": ["webui"],\n'
                              '    "matches": [\n'
                              '      "chrome://settings/*"\n',
                       '  "autofillPrivate": [{\n'
                       '    "dependencies": ["permission:autofillPrivate"],\n'
                       '    "contexts": ["privileged_extension"]\n'
                       '  }, {\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": [\n'
                       '      "chrome://settings/*",\n'
                       '      "chrome://loafer-settings.top-chrome/*"\n',
                       "autofillPrivate for Loafer's Settings"))

    # Import from a bookmarks file in Loafer's Settings window (LOAF-272
    # part D). The file picker's parent was "the browser window this tab is
    # in" -- the Settings window isn't a tab, and that dereferenced null.
    # Without one, the picker hangs on the page's own window. And
    # --loafer-import-file=<path> takes the place of the picker, for the
    # verifier: headless has no file dialog to answer.
    idh = root + "/chrome/browser/ui/webui/settings/import_data_handler.cc"
    # Anchored on the picker alone: the args check above it changes (158:
    # DCHECK became CHECK, NotFatalUntil).
    print("   " + edit(idh,
                       "  select_file_dialog_ = ui::SelectFileDialog::Create(\n",
                       "  // Loafer (LOAF-272): the verifier's file, in the picker's place.\n"
                       "  if (const base::CommandLine& cl = *base::CommandLine::ForCurrentProcess();\n"
                       "      cl.HasSwitch(\"loafer-import-file\")) {\n"
                       "    FileSelected(\n"
                       "        ui::SelectedFileInfo(cl.GetSwitchValuePath(\"loafer-import-file\")), 0);\n"
                       "    return;\n"
                       "  }\n"
                       "  select_file_dialog_ = ui::SelectFileDialog::Create(\n",
                       "import_data_handler.cc: Loafer's test file"))
    print("   " + edit(idh,
                       "  select_file_dialog_->SelectFile(\n"
                       "      ui::SelectFileDialog::SELECT_OPEN_FILE, std::u16string(),\n"
                       "      base::FilePath(), &file_type_info, 0, base::FilePath::StringType(),\n"
                       "      browser->GetWindow()->GetNativeWindow(), nullptr);\n",
                       "  // Loafer (LOAF-272): from the Settings window, no tab and no browser;\n"
                       "  // the picker hangs on the page's own window.\n"
                       "  select_file_dialog_->SelectFile(\n"
                       "      ui::SelectFileDialog::SELECT_OPEN_FILE, std::u16string(),\n"
                       "      base::FilePath(), &file_type_info, 0, base::FilePath::StringType(),\n"
                       "      browser ? browser->GetWindow()->GetNativeWindow()\n"
                       "              : web_ui()->GetWebContents()->GetTopLevelNativeWindow(),\n"
                       "      nullptr);\n",
                       "import_data_handler.cc: the picker's parent"))
    if '#include "base/command_line.h"' not in open(idh).read():
        print("   " + edit(idh, '#include "chrome/browser/ui/webui/settings/import_data_handler.h"\n',
                           '#include "chrome/browser/ui/webui/settings/import_data_handler.h"\n\n'
                           '#include "base/command_line.h"\n',
                           "import_data_handler.cc: include"))

    # Ctrl+, and the menu's Settings open Loafer's Settings window (LOAF-190):
    # Chromium's page is behind its "Advanced settings". A window without
    # the sidebar keeps Chromium's page.
    print("   " + edit(ctl, "    case IDC_OPTIONS:\n"
                            "      ShowSettings(webui::GetBrowserForOpeningWebUi(browser_));\n"
                            "      break;\n",
                       "    case IDC_OPTIONS:\n"
                       "      // Loafer (LOAF-190): the Settings window.\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);\n"
                       "          view && view->HasLoaferSidebar()) {\n"
                       "        LoaferSettingsWindow::Show(browser_);\n"
                       "        break;\n"
                       "      }\n"
                       "      ShowSettings(webui::GetBrowserForOpeningWebUi(browser_));\n"
                       "      break;\n",
                       "command controller settings window"))
    # The menu's Extensions opens Loafer's own Extensions page (LOAF-193), in
    # the Settings window; chrome://extensions stays by its address.
    print("   " + edit(ctl, "    case IDC_MANAGE_EXTENSIONS:\n"
                            "    case IDC_SAFETY_HUB_MANAGE_EXTENSIONS:\n"
                            "      ShowExtensions(webui::GetBrowserForOpeningWebUi(browser_));\n"
                            "      break;\n",
                       "    case IDC_MANAGE_EXTENSIONS:\n"
                       "    case IDC_SAFETY_HUB_MANAGE_EXTENSIONS:\n"
                       "      // Loafer (LOAF-193): the Settings window's Extensions.\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);\n"
                       "          view && view->HasLoaferSidebar()) {\n"
                       "        LoaferSettingsWindow::Show(browser_, \"extensions\");\n"
                       "        break;\n"
                       "      }\n"
                       "      ShowExtensions(webui::GetBrowserForOpeningWebUi(browser_));\n"
                       "      break;\n",
                       "command controller extensions page"))

    # Chromium's links into its settings page open Loafer's Settings window
    # on the matching place (LOAF-273): nearly all of them -- Ctrl+Shift+Del,
    # History's "Clear browsing data", content-setting bubbles' "Manage",
    # page info, the autofill popup's "Manage addresses", the translate and
    # Memory Saver bubbles -- end in ShowSettingsSubPageInTabbedBrowser; the
    # site ones and About open their page themselves. A place the window
    # doesn't have, and a window without the sidebar, keep Chromium's page;
    # loafer://settings typed stays Chromium's page.
    pages = root + "/chrome/browser/ui/chrome_pages.cc"
    print("   " + edit(pages, '#include "chrome/browser/ui/scoped_tabbed_browser_displayer.h"\n',
                       '#include "chrome/browser/ui/scoped_tabbed_browser_displayer.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"\n',
                       "chrome_pages: include"))
    print("   " + edit(pages, "  FocusWebContents(browser);\n"
                              "  ShowSingletonTabIgnorePathOverwriteNTP(browser, GetSettingsUrl(sub_page));\n",
                       "  // Loafer (LOAF-273): the Settings window, where it has the place.\n"
                       "  if (LoaferSettingsWindow::ShowForChromiumSubPage(browser, sub_page)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  FocusWebContents(browser);\n"
                       "  ShowSingletonTabIgnorePathOverwriteNTP(browser, GetSettingsUrl(sub_page));\n",
                       "chrome_pages: settings sub-pages"))
    print("   " + edit(pages, "  NavigateParams params(profile, link_destination, ui::PAGE_TRANSITION_TYPED);\n"
                              "  params.disposition = ui::mojom::WindowOpenDisposition::kNewForegroundTab;\n"
                              "  params.browser = browser;\n"
                              "  Navigate(&params);\n"
                              "}\n\n"
                              "void ShowSiteSettingsFileSystemImpl(",
                       "  // Loafer (LOAF-273): the site's page in the Settings window.\n"
                       "  if (LoaferSettingsWindow::ShowForChromiumSubPage(\n"
                       "          browser, link_destination.PathForRequestPiece().substr(1))) {\n"
                       "    return;\n"
                       "  }\n"
                       "  NavigateParams params(profile, link_destination, ui::PAGE_TRANSITION_TYPED);\n"
                       "  params.disposition = ui::mojom::WindowOpenDisposition::kNewForegroundTab;\n"
                       "  params.browser = browser;\n"
                       "  Navigate(&params);\n"
                       "}\n\n"
                       "void ShowSiteSettingsFileSystemImpl(",
                       "chrome_pages: site settings"))
    print("   " + edit(pages, "    url = url.ReplaceComponents(replacements);\n"
                              "  }\n\n"
                              "  ShowSingletonTabIgnorePathOverwriteNTP(browser, url);\n"
                              "}\n",
                       "    url = url.ReplaceComponents(replacements);\n"
                       "  }\n\n"
                       "  // Loafer (LOAF-273): All sites, in the Settings window.\n"
                       "  if (LoaferSettingsWindow::ShowForChromiumSubPage(browser,\n"
                       "                                                  kAllSitesSettingsSubpage)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  ShowSingletonTabIgnorePathOverwriteNTP(browser, url);\n"
                       "}\n",
                       "chrome_pages: all sites"))
    print("   " + edit(pages, '  base::RecordAction(UserMetricsAction("AboutChrome"));\n'
                              "  ShowSingletonTabIgnorePathOverwriteNTP(browser, GURL(kChromeUIHelpURL));\n",
                       '  base::RecordAction(UserMetricsAction("AboutChrome"));\n'
                       "  // Loafer (LOAF-273): About, in the Settings window.\n"
                       '  if (LoaferSettingsWindow::ShowForChromiumSubPage(browser, "help")) {\n'
                       "    return;\n"
                       "  }\n"
                       "  ShowSingletonTabIgnorePathOverwriteNTP(browser, GURL(kChromeUIHelpURL));\n",
                       "chrome_pages: about"))
    # The page's right-click "Language settings" and a protocol handler's
    # "Settings" opened Chromium's page by its address; through chrome_pages
    # they reach the window too.
    rvcm = root + "/chrome/browser/renderer_context_menu/render_view_context_menu.cc"
    print("   " + edit(rvcm, "      event_flags, ui::mojom::WindowOpenDisposition::kNewForegroundTab);\n"
                             "  GURL url = chrome::GetSettingsUrl(chrome::kLanguageOptionsSubPage);\n",
                       "      event_flags, ui::mojom::WindowOpenDisposition::kNewForegroundTab);\n"
                       "  // Loafer (LOAF-273): Languages, in the Settings window.\n"
                       "  if (LoaferSettingsWindow::ShowForChromiumSubPage(\n"
                       "          GetBrowser(), chrome::kLanguageOptionsSubPage)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  GURL url = chrome::GetSettingsUrl(chrome::kLanguageOptionsSubPage);\n",
                       "context menu: language settings"))
    print("   " + edit(rvcm, "      event_flags, ui::mojom::WindowOpenDisposition::kNewForegroundTab);\n"
                             "  GURL url = chrome::GetSettingsUrl(chrome::kHandlerSettingsSubPage);\n",
                       "      event_flags, ui::mojom::WindowOpenDisposition::kNewForegroundTab);\n"
                       "  // Loafer (LOAF-273): Site settings' handlers, in the Settings window.\n"
                       "  if (LoaferSettingsWindow::ShowForChromiumSubPage(\n"
                       "          GetBrowser(), chrome::kHandlerSettingsSubPage)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  GURL url = chrome::GetSettingsUrl(chrome::kHandlerSettingsSubPage);\n",
                       "context menu: handler settings"))
    print("   " + edit(rvcm, '#include "chrome/browser/ui/chrome_pages.h"\n',
                       '#include "chrome/browser/ui/chrome_pages.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"\n',
                       "context menu: include"))
    print("   " + edit(ctl, "    case IDC_SHOW_DOWNLOADS:\n"
                            "      ShowDownloads(webui::GetBrowserForOpeningWebUi(browser_));\n"
                            "      break;\n",
                       "    case IDC_SHOW_DOWNLOADS:\n"
                       "      // Loafer (LOAF-83): the sidebar's downloads sheet.\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);\n"
                       "          view && view->ToggleLoaferDownloads()) {\n"
                       "        break;\n"
                       "      }\n"
                       "      ShowDownloads(webui::GetBrowserForOpeningWebUi(browser_));\n"
                       "      break;\n",
                       "command controller downloads sheet"))
    # Ctrl+H searches history in the command bar (LOAF-312,
    # 2026-10-18; the sidebar's history sheet before, LOAF-283), Loafer's
    # history page (loafer://history) from there. A window without the
    # sidebar gets the page; Chromium's stays at chrome://history, by its
    # address.
    print("   " + edit(ctl, "    case IDC_SHOW_HISTORY:\n"
                            "      ShowHistory(webui::GetBrowserForOpeningWebUi(browser_));\n"
                            "      break;\n",
                       "    case IDC_SHOW_HISTORY:\n"
                       "      // Loafer (LOAF-312): the command bar, searching history.\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);\n"
                       "          view && view->HasLoaferSidebar()) {\n"
                       "        LoaferCommandBarHost::ToggleHistory(browser_);\n"
                       "        break;\n"
                       "      }\n"
                       "      ShowSingletonTab(webui::GetBrowserForOpeningWebUi(browser_),\n"
                       "                       GURL(\"loafer://history/\"));\n"
                       "      break;\n",
                       "command controller history in the command bar"))

    # Chromium's download bubble (LOAF-83) never opens: it hangs off the
    # toolbar's download icon, and with no toolbar it floated at the page's
    # top left. ShowBubble is where every one of them
    # goes through -- the partial view a download starting or finishing
    # opens, the full one, a dangerous file's warning. The sidebar's sheet
    # has all of it, Keep and Discard included, and its button's ring and dot
    # say when a download starts and ends.
    dtc = root + "/chrome/browser/ui/views/download/bubble/download_toolbar_ui_controller.cc"
    print("   " + edit(dtc, "void DownloadToolbarUIController::ShowBubble(\n"
                            "    DownloadBubbleMode mode,\n"
                            "    std::optional<ContentId> content_id) {\n",
                       "void DownloadToolbarUIController::ShowBubble(\n"
                       "    DownloadBubbleMode mode,\n"
                       "    std::optional<ContentId> content_id) {\n"
                       "  // Loafer (LOAF-83): a window with the sidebar has its downloads\n"
                       "  // sheet instead.\n"
                       "  if (browser_view_->HasLoaferSidebar()) {\n"
                       "    return;\n"
                       "  }\n",
                       "download bubble never opens"))
    print("   " + edit(ctl, "    case IDC_SELECT_NEXT_TAB:\n",
                       "    case IDC_LOAFER_COMMAND_BAR:\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_)) {\n"
                       "        view->ShowLoaferCommandBar();\n"
                       "      }\n"
                       "      break;\n"
                       "    case IDC_LOAFER_TOGGLE_TOOLBAR:\n"
                       "      loafer::shell::ToggleToolbar();\n"
                       "      break;\n"
                       "    case IDC_LOAFER_TOGGLE_SIDEBAR:\n"
                       "      // This window's own (LOAF-378).\n"
                       "      LoaferSidebarPeek::Toggle(browser_);\n"
                       "      break;\n"
                       "    case IDC_LOAFER_NEXT_SPACE:\n"
                       "    case IDC_LOAFER_PREVIOUS_SPACE:\n"
                       "      if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "              browser_->GetProfile())) {\n"
                       "        spaces->CycleSpace(browser_, id == IDC_LOAFER_NEXT_SPACE ? 1 : -1);\n"
                       "      }\n"
                       "      break;\n"
                       "    // Loafer's Arc keys (LOAF-186).\n"
                       "    case IDC_LOAFER_SELECT_SPACE_1:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_2:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_3:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_4:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_5:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_6:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_7:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_8:\n"
                       "    case IDC_LOAFER_SELECT_SPACE_9:\n"
                       "    case IDC_LOAFER_TOGGLE_PIN:\n"
                       "    case IDC_LOAFER_CLEAR_SPACE:\n"
                       "    case IDC_LOAFER_CLOSE_SPLIT:\n"
                       "    case IDC_LOAFER_FOCUS_SPLIT_1:\n"
                       "    case IDC_LOAFER_FOCUS_SPLIT_2:\n"
                       "    case IDC_LOAFER_UNLOAD_OTHER_TABS:  // LOAF-401\n"
                       "    case IDC_LOAFER_UNLOAD_SPACE:\n"
                       "      if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "              browser_->GetProfile())) {\n"
                       "        spaces->RunKeyCommand(browser_, id);\n"
                       "      }\n"
                       "      break;\n"
                       "    case IDC_LOAFER_PICTURE_IN_PICTURE:  // LOAF-390\n"
                       "      loafer::TogglePictureInPicture(browser_);\n"
                       "      break;\n"
                       "    case IDC_LOAFER_SCREENSHOT:  // LOAF-395\n"
                       "    case IDC_LOAFER_SCREENSHOT_FULL_PAGE:\n"
                       "      loafer::TakeScreenshot(browser_,\n"
                       "                             id == IDC_LOAFER_SCREENSHOT_FULL_PAGE);\n"
                       "      break;\n"
                       "    case IDC_LOAFER_READER_VIEW:  // LOAF-600\n"
                       "      loafer::reader::Toggle(browser_);\n"
                       "      break;\n"
                       "    case IDC_LOAFER_NEW_LINK_WINDOW:  // LOAF-504\n"
                       "      loafer::shell::OpenEmptyLinkWindow(browser_->GetProfile());\n"
                       "      break;\n"
                       "    case IDC_LOAFER_CHECK_FOR_UPDATES:  // LOAF-498\n"
                       "      loafer::update::UpdateService::Get().CheckNow();\n"
                       "      break;\n"
                       "    case IDC_LOAFER_RESTART_TO_UPDATE:\n"
                       "      loafer::update::UpdateService::Get().Restart();\n"
                       "      break;\n"
                       "    case IDC_LOAFER_OPEN_IN_MAIN_WINDOW:\n"
                       "      // A link window's page into its space, as its chip does.\n"
                       "      if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "              browser_->GetProfile());\n"
                       "          spaces && spaces->IsLinkWindow(browser_->GetSessionID().id())) {\n"
                       "        spaces->OpenPopupAsTab(browser_);\n"
                       "      }\n"
                       "      break;\n"
                       "    case IDC_SELECT_NEXT_TAB:\n",
                       "command controller case"))
    # Ctrl+O in a small window sends its page into its space, as Arc's
    # Little Arc does (LOAF-504, 2026-12-04); elsewhere it opens a file.
    print("   " + edit(ctl, "    case IDC_OPEN_FILE:\n"
                            "      BrowserSelectFileDialogController::From(browser_)->OpenFile();\n",
                       "    case IDC_OPEN_FILE:\n"
                       "      // Loafer (LOAF-504): a small window's Ctrl+O is its chip's.\n"
                       "      if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "              browser_->GetProfile());\n"
                       "          spaces && spaces->IsLinkWindow(browser_->GetSessionID().id())) {\n"
                       "        spaces->OpenPopupAsTab(browser_);\n"
                       "        break;\n"
                       "      }\n"
                       "      BrowserSelectFileDialogController::From(browser_)->OpenFile();\n",
                       "command controller open file"))
    print("   " + edit(ctl, "  command_updater_->UpdateCommandEnabled(IDC_SELECT_NEXT_TAB, supports_tabs);\n",
                       "  command_updater_->UpdateCommandEnabled(IDC_SELECT_NEXT_TAB, supports_tabs);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_NEXT_SPACE, supports_tabs);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_PREVIOUS_SPACE,\n"
                       "                                         supports_tabs);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_COMMAND_BAR, supports_tabs);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_TOGGLE_TOOLBAR, supports_tabs);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_TOGGLE_SIDEBAR, supports_tabs);\n"
                       "  for (int loafer_id = IDC_LOAFER_SELECT_SPACE_1;\n"
                       "       loafer_id <= IDC_LOAFER_UNLOAD_SPACE; ++loafer_id) {\n"
                       "    command_updater_->UpdateCommandEnabled(loafer_id, supports_tabs);\n"
                       "  }\n"
                       "  // A small window's keys (LOAF-504) work in every window, a popup's\n"
                       "  // too; the second does nothing outside a link window.\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_NEW_LINK_WINDOW, true);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_OPEN_IN_MAIN_WINDOW,\n"
                       "                                         true);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_READER_VIEW,\n"
                       "                                         supports_tabs);\n"
                       "  // Loafer's own updates (LOAF-498): each does nothing where it\n"
                       "  // has nothing to do.\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_CHECK_FOR_UPDATES,\n"
                       "                                         true);\n"
                       "  command_updater_->UpdateCommandEnabled(IDC_LOAFER_RESTART_TO_UPDATE,\n"
                       "                                         true);\n",
                       "command controller enable"))

    # New tab opens the command bar instead of an empty tab (2026-09-22):
    # the tab is created only once something is actually chosen, so a browser
    # never fills up with identical blank tabs.
    print("   " + edit(ctl, "    case IDC_NEW_TAB: {\n"
                            "      NewTab(browser_, NewTabTypes::kNewTabCommand);\n"
                            "      break;\n"
                            "    }\n",
                       "    case IDC_NEW_TAB: {\n"
                       "      if (BrowserView* view =\n"
                       "              BrowserView::GetBrowserViewForBrowser(browser_)) {\n"
                       "        if (loafer::shell::NewTabOpensCommandBar() &&\n"
                       "            browser_->GetTabStripModel() &&\n"
                       "            !browser_->GetTabStripModel()->empty()) {\n"
                       "          // The bar remembers it was opened this way; whatever the user\n"
                       "          // picks lands in a new tab rather than replacing this one.\n"
                       "          view->ShowLoaferCommandBar(/*for_new_tab=*/true);\n"
                       "          break;\n"
                       "        }\n"
                       "      }\n"
                       "      NewTab(browser_, NewTabTypes::kNewTabCommand);\n"
                       "      break;\n"
                       "    }\n",
                       "command controller new tab"))

    # Alt+Shift+N (IDC_NEW_SPLIT_TAB) opens the command bar first
    # (2026-09-28, LOAF-112): the split is made once something is chosen and
    # starts loading, never with Chromium's "Choose a tab" page in an empty
    # half. Over the empty window there is nothing to split with, so it is
    # New Tab; a split already on screen keeps upstream's no-op.
    print("   " + edit(ctl, "    case IDC_NEW_SPLIT_TAB:\n"
                            "      if (!browser_->tab_strip_model()->GetActiveTab()->IsSplit()) {\n"
                            "        NewSplitTab(browser_, split_tabs::SplitTabLayout::kSideBySide,\n"
                            "                    split_tabs::SplitTabCreatedSource::kKeyboardShortcut);\n"
                            "      }\n"
                            "      break;\n",
                       "    case IDC_NEW_SPLIT_TAB:\n"
                       "      if (BrowserView* view = BrowserView::GetBrowserViewForBrowser(browser_);\n"
                       "          view && loafer::shell::AlwaysCustomFrame()) {\n"
                       "        tabs::TabInterface* active =\n"
                       "            browser_->tab_strip_model()->GetActiveTab();\n"
                       "        if (!active || loafer::shell::IsPlaceholderTab(active->GetContents())) {\n"
                       "          view->ShowLoaferCommandBar(/*for_new_tab=*/true);\n"
                       "        } else if (!active->IsSplit()) {\n"
                       "          view->ShowLoaferCommandBar(/*for_new_tab=*/false,\n"
                       "                                     /*for_split=*/true);\n"
                       "        }\n"
                       "        break;\n"
                       "      }\n"
                       "      if (!browser_->tab_strip_model()->GetActiveTab()->IsSplit()) {\n"
                       "        NewSplitTab(browser_, split_tabs::SplitTabLayout::kSideBySide,\n"
                       "                    split_tabs::SplitTabCreatedSource::kKeyboardShortcut);\n"
                       "      }\n"
                       "      break;\n",
                       "command controller split: command bar first"))

    # Switching tabs by key stays within the active space, in the sidebar's
    # order (LOAF-70): Chromium's own commands walk the whole strip, other
    # spaces' tabs and the placeholder included, which a switch hides.
    print("   " + edit(ctl, "  // The order of commands in this switch statement must match the function\n"
                            "  // declaration order in browser.h!\n"
                            "  switch (id) {\n",
                       "  // Loafer (LOAF-70): the tab-switching keys stay within the active\n"
                       "  // space, in the sidebar's order.\n"
                       "  if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "          browser_->GetProfile());\n"
                       "      spaces && spaces->HandleTabSelectionCommand(\n"
                       "                    browser_, id, IsCtrlTabMruEnabled(browser_),\n"
                       "                    TabStripUserGestureDetails(\n"
                       "                        TabStripUserGestureDetails::GestureType::kKeyboard,\n"
                       "                        time_stamp))) {\n"
                       "    return;\n"
                       "  }\n"
                       "\n"
                       "  // The order of commands in this switch statement must match the function\n"
                       "  // declaration order in browser.h!\n"
                       "  switch (id) {\n",
                       "command controller tab selection"))

    # --- rebindable shortcuts -----------------------------------------------
    # 10. the built-in table becomes GetDefaultAcceleratorList(); the public
    #     GetAcceleratorList() returns it with the user's overrides applied.
    accel = root + "/chrome/browser/ui/accelerator_table.cc"
    # M157 dropped the file's tabs/features.h include; anchored on the one
    # before.
    print("   " + edit(accel, '#include "chrome/browser/ui/actions/command_id_to_action_id.h"\n',
                       '#include "chrome/browser/ui/actions/command_id_to_action_id.h"\n'
                       '#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"\n',
                       "accelerator_table include"))
    print("   " + edit(accel, "std::vector<AcceleratorMapping> GetAcceleratorList() {\n"
                              "  std::vector<AcceleratorMapping>* accelerators = GetAcceleratorsPointer();\n",
                       "std::vector<AcceleratorMapping> GetDefaultAcceleratorList() {\n"
                       "  std::vector<AcceleratorMapping>* accelerators = GetAcceleratorsPointer();\n",
                       "accelerator_table default list"))
    print("   " + edit(accel, "void ClearAcceleratorListForTesting() {\n",
                       "// Loafer: the table every window registers and every menu reads, with the\n"
                       "// user's rebinds from Local State applied.\n"
                       "std::vector<AcceleratorMapping> GetAcceleratorList() {\n"
                       "  std::vector<AcceleratorMapping> list = GetDefaultAcceleratorList();\n"
                       # M158 links this file into Android, which has no
                       # Settings > Shortcuts (Loafer Mobile, LMOB-75).
                       "#if !BUILDFLAG(IS_ANDROID)\n"
                       "  loafer::shortcuts::ApplyOverrides(&list);\n"
                       "#endif\n"
                       "  return list;\n"
                       "}\n\n"
                       "void ClearAcceleratorListForTesting() {\n",
                       "accelerator_table override wrapper"))

    # 11. every window re-registers its accelerators when the pref changes.
    bvh = root + "/chrome/browser/ui/views/frame/browser_view.h"
    print("   " + edit(bvh, '#include "base/scoped_observation.h"\n',
                       '#include "base/scoped_observation.h"\n'
                       '#include "components/prefs/pref_change_registrar.h"\n',
                       "browser_view.h include"))
    print("   " + edit(bvh, "  void LoadAccelerators();\n",
                       "  void LoadAccelerators();\n"
                       "  // Loafer: drop and re-register all accelerators (shortcut rebound).\n"
                       "  void ReloadAccelerators();\n",
                       "browser_view.h decl"))
    # Public: the command controller calls these.
    print("   " + edit(bvh, "  void CreateTabSearchBubble() override;\n"
                            "  void CloseTabSearchBubble() override;\n",
                       "  void CreateTabSearchBubble() override;\n"
                       "  void CloseTabSearchBubble() override;\n"
                       "  // Loafer: the floating command bar.\n"
                       "  void ShowLoaferCommandBar(bool for_new_tab = false,\n"
                       "                            bool for_split = false);\n"
                       "  void CloseLoaferCommandBar();\n"
                       "  // Loafer: the native toolbar was shown or hidden.\n"
                       "  void LoaferToolbarHiddenChanged();\n"
                       "  // Loafer: the sidebar was shown or hidden (Ctrl+B).\n"
                       "  void LoaferSidebarHiddenChanged();\n"
                       "  // Loafer: the margin around the page was changed (LOAF-250).\n"
                       "  void LoaferContentMarginChanged();\n"
                       "  // Loafer: true once, if this command bar was opened by \"new tab\".\n"
                       "  bool ConsumeLoaferCommandBarNewTab();\n"
                       "  // Loafer: true once, if it was opened to start a split (LOAF-112).\n"
                       "  bool ConsumeLoaferCommandBarSplit();\n"
                       "  // Loafer (LOAF-83): the sidebar's downloads sheet opened or shut,\n"
                       "  // a hidden sidebar peeking out for it. False without the sidebar.\n"
                       "  bool ToggleLoaferDownloads();\n"
                       "  bool HasLoaferSidebar();\n",
                       "browser_view.h public decl"))
    print("   " + edit(bvh, "  std::map<ui::Accelerator, int> accelerator_table_;\n",
                       "  std::map<ui::Accelerator, int> accelerator_table_;\n"
                       "  PrefChangeRegistrar loafer_shortcuts_registrar_;\n"
                       "  std::unique_ptr<LoaferCommandBarHost> loafer_commandbar_host_;\n"
                       "  bool loafer_commandbar_new_tab_ = false;\n"
                       "  bool loafer_commandbar_split_ = false;\n"
                       "  // The sidebar's key pressed twice (LOAF-186): when the last press\n"
                       "  // came, and whether the sidebar was hidden then.\n"
                       "  base::TimeTicks loafer_sidebar_key_at_;\n"
                       "  bool loafer_sidebar_hidden_at_key_ = false;\n",
                       "browser_view.h member"))
    print("   " + edit(bvh, "class BookmarkBarView;\n",
                       "class BookmarkBarView;\nclass LoaferCommandBarHost;\n",
                       "browser_view.h fwd decl"))
    bvc = root + "/chrome/browser/ui/views/frame/browser_view.cc"
    # The sidebar's key twice (LOAF-186, 2026-09-29), as in Arc. A page
    # sees a non-reserved shortcut before the browser does, and one that uses
    # it -- a web app's own Ctrl+S "save" -- keeps it: the sidebar doesn't
    # move. A second press within half a second, the sidebar still as it was,
    # is taken by the browser before the page sees it. A first press the page
    # left alone has toggled the sidebar already, so a second is an ordinary
    # one.
    print("   " + edit(bvc,
                       "  // Executing the command may cause |this| object to be destroyed.\n"
                       "  if (controller->IsReservedCommandOrKey(id, event)) {\n",
                       "  // Loafer (LOAF-186): the sidebar's key twice, for a page that uses it.\n"
                       "  if (id == IDC_LOAFER_TOGGLE_SIDEBAR &&\n"
                       "      event.GetType() == blink::WebInputEvent::Type::kRawKeyDown &&\n"
                       "      !(event.GetModifiers() & blink::WebInputEvent::kIsAutoRepeat)) {\n"
                       "    const base::TimeTicks now = base::TimeTicks::Now();\n"
                       "    // This window's own (LOAF-378).\n"
                       "    const LoaferSidebarPeek* peek =\n"
                       "        vertical_tab_strip_region_view_\n"
                       "            ? vertical_tab_strip_region_view_->loafer_peek()\n"
                       "            : nullptr;\n"
                       "    const bool hidden =\n"
                       "        peek ? peek->UserHidden() : loafer::shell::SidebarHidden();\n"
                       "    if (!loafer_sidebar_key_at_.is_null() &&\n"
                       "        now - loafer_sidebar_key_at_ < base::Milliseconds(500) &&\n"
                       "        hidden == loafer_sidebar_hidden_at_key_) {\n"
                       "      loafer_sidebar_key_at_ = base::TimeTicks();\n"
                       "      UpdateAcceleratorMetrics(accelerator, id);\n"
                       "      return focus_manager->ProcessAccelerator(accelerator)\n"
                       "                 ? content::KeyboardEventProcessingResult::HANDLED\n"
                       "                 : content::KeyboardEventProcessingResult::NOT_HANDLED;\n"
                       "    }\n"
                       "    loafer_sidebar_key_at_ = now;\n"
                       "    loafer_sidebar_hidden_at_key_ = hidden;\n"
                       "  }\n"
                       "  // Executing the command may cause |this| object to be destroyed.\n"
                       "  if (controller->IsReservedCommandOrKey(id, event)) {\n",
                       "browser_view: the sidebar key twice"))
    print("   " + edit(bvc, '#include "chrome/browser/ui/accelerator_table.h"\n',
                       '#include "chrome/browser/ui/accelerator_table.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"\n'
                       '#include "chrome/browser/ui/views/frame/multi_contents_resize_area.h"\n',
                       "browser_view.cc include"))
    print("   " + edit(bvc, "void BrowserView::LoadAccelerators() {\n"
                            "  views::FocusManager* focus_manager = GetFocusManager();\n"
                            "  CHECK(focus_manager, base::NotFatalUntil::M162);\n",
                       "void BrowserView::LoadAccelerators() {\n"
                       "  views::FocusManager* focus_manager = GetFocusManager();\n"
                       "  CHECK(focus_manager, base::NotFatalUntil::M162);\n"
                       "  // Loafer: follow shortcut rebinds (Local State) for the life of the window.\n"
                       "  if (loafer_shortcuts_registrar_.IsEmpty() && g_browser_process &&\n"
                       "      g_browser_process->local_state()) {\n"
                       "    loafer_shortcuts_registrar_.Init(g_browser_process->local_state());\n"
                       "    loafer_shortcuts_registrar_.Add(\n"
                       "        loafer::shortcuts::kPrefName,\n"
                       "        base::BindRepeating(&BrowserView::ReloadAccelerators,\n"
                       "                            base::Unretained(this)));\n"
                       "    loafer_shortcuts_registrar_.Add(\n"
                       "        loafer::shell::kToolbarHiddenPref,\n"
                       "        base::BindRepeating(&BrowserView::LoaferToolbarHiddenChanged,\n"
                       "                            base::Unretained(this)));\n"

                       "    loafer_shortcuts_registrar_.Add(\n"
                       "        loafer::shell::kContentMarginPref,\n"
                       "        base::BindRepeating(&BrowserView::LoaferContentMarginChanged,\n"
                       "                            base::Unretained(this)));\n"
                       "  }\n",
                       "browser_view.cc registrar"))
    print("   " + edit(bvc, "  if (accelerator_table_.find(escape_released) == accelerator_table_.end()) {\n"
                            "    focus_manager->RegisterAccelerator(\n"
                            "        escape_released, ui::AcceleratorManager::kNormalPriority, this);\n"
                            "  }\n"
                            "#endif\n"
                            "}\n",
                       "  if (accelerator_table_.find(escape_released) == accelerator_table_.end()) {\n"
                       "    focus_manager->RegisterAccelerator(\n"
                       "        escape_released, ui::AcceleratorManager::kNormalPriority, this);\n"
                       "  }\n"
                       "#endif\n"
                       "}\n\n"
                       "void BrowserView::ReloadAccelerators() {\n"
                       "  if (views::FocusManager* focus_manager = GetFocusManager()) {\n"
                       "    focus_manager->UnregisterAccelerators(this);\n"
                       "  }\n"
                       "  accelerator_table_.clear();\n"
                       "  LoadAccelerators();\n"
                       "}\n\n"
                       "void BrowserView::ShowLoaferCommandBar(bool for_new_tab, bool for_split) {\n"
                       "  if (!loafer_commandbar_host_) {\n"
                       "    loafer_commandbar_host_ = std::make_unique<LoaferCommandBarHost>(this);\n"
                       "  }\n"
                       "  loafer_commandbar_new_tab_ = for_new_tab;\n"
                       "  loafer_commandbar_split_ = for_split;\n"
                       "  loafer_commandbar_host_->Show();\n"
                       "}\n\n"
                       "bool BrowserView::ToggleLoaferDownloads() {\n"
                       "  LoaferSidebarWebView* sidebar = LoaferSidebarWebView::FindIn(this);\n"
                       "  if (!sidebar) {\n"
                       "    return false;\n"
                       "  }\n"
                       "  if (LoaferSidebarPeek* peek = LoaferSidebarPeek::ForBrowser(browser())) {\n"
                       "    peek->PeekOut();\n"
                       "  }\n"
                       "  sidebar->ToggleDownloads();\n"
                       "  return true;\n"
                       "}\n\n"
                       "bool BrowserView::HasLoaferSidebar() {\n"
                       "  return !!LoaferSidebarWebView::FindIn(this);\n"
                       "}\n\n"
                       "bool BrowserView::ConsumeLoaferCommandBarNewTab() {\n"
                       "  const bool was = loafer_commandbar_new_tab_;\n"
                       "  loafer_commandbar_new_tab_ = false;\n"
                       "  return was;\n"
                       "}\n\n"
                       "bool BrowserView::ConsumeLoaferCommandBarSplit() {\n"
                       "  const bool was = loafer_commandbar_split_;\n"
                       "  loafer_commandbar_split_ = false;\n"
                       "  return was;\n"
                       "}\n\n"
                       "void BrowserView::CloseLoaferCommandBar() {\n"
                       "  if (loafer_commandbar_host_) {\n"
                       "    loafer_commandbar_host_->Close();\n"
                       "  }\n"
                       "}\n\n"
                       "void BrowserView::LoaferToolbarHiddenChanged() {\n"
                       "  // The toolbar's presence is decided by WindowFeatureController exactly\n"
                       "  // as in fullscreen, so refresh the same way a fullscreen change does:\n"
                       "  // commands and bookmark-bar state, then the top container's layout.\n"
                       "  if (browser_widget_ && browser_widget_->IsClosed()) {\n"
                       "    return;\n"
                       "  }\n"
                       "  // M153 removed Browser::WindowFullscreenStateChanged(). This is the\n"
                       "  // hook upstream added for exactly this case -- the top UI shown or\n"
                       "  // hidden without a fullscreen transition: commands and bookmark\n"
                       "  // bar refresh with reason kToolbarOptionChange. M155 moved the\n"
                       "  // manager out of BrowserWindowFeatures into ExclusiveAccessManager::From.\n"
                       "  ExclusiveAccessManager::From(browser_)\n"
                       "      ->fullscreen_controller()\n"
                       "      ->FullscreenTopUIStateChanged();\n"
                       "  ToolbarSizeChanged(false);\n"
                       "  if (toolbar_) {\n"
                       "    toolbar_->SetVisible(IsToolbarVisible());\n"
                       "  }\n"
                       "  InvalidateLayout();\n"
                       "}\n\n"
                       "void BrowserView::LoaferSidebarHiddenChanged() {\n"
                       "  // The sidebar region reports a zero preferred width while hidden, so\n"
                       "  // the page simply takes the whole window. It stays visible: hidden,\n"
                       "  // it is the peek's hot zone at the left edge, and the peek (LOAF-78)\n"
                       "  // -- with the sidebar page out of sight, and nothing to focus, until\n"
                       "  // one.\n"
                       "  if (browser_widget_ && browser_widget_->IsClosed()) {\n"
                       "    return;\n"
                       "  }\n"
                       "  if (vertical_tab_strip_region_view_) {\n"
                       "    if (LoaferSidebarPeek* peek =\n"
                       "            vertical_tab_strip_region_view_->loafer_peek()) {\n"
                       "      peek->SidebarHiddenChanged();\n"
                       "    }\n"
                       "    vertical_tab_strip_region_view_->InvalidateLayout();\n"
                       "  }\n"
                       "  InvalidateLayout();\n"
                       "}\n\n"
                       "void BrowserView::LoaferContentMarginChanged() {\n"
                       "  // Everything that frames the page reads the margin as it lays out --\n"
                       "  // the card, the top strip, a split's gap and divider, the infobar, the\n"
                       "  // peek's handle -- and the frame its corner radius as it paints: the\n"
                       "  // whole window laid out and painted again (LOAF-250).\n"
                       "  if (browser_widget_ && browser_widget_->IsClosed()) {\n"
                       "    return;\n"
                       "  }\n"
                       "  views::Widget* widget = GetWidget();\n"
                       "  if (!widget || !widget->GetRootView()) {\n"
                       "    return;\n"
                       "  }\n"
                       "  auto invalidate = [](auto& self, views::View* view) -> void {\n"
                       "    // A split's divider keeps its width as a set preferred size.\n"
                       "    if (auto* area = views::AsViewClass<MultiContentsResizeArea>(view)) {\n"
                       "      area->LoaferMarginChanged();\n"
                       "    }\n"
                       "    view->InvalidateLayout();\n"
                       "    for (views::View* child : view->children()) {\n"
                       "      self(self, child);\n"
                       "    }\n"
                       "  };\n"
                       "  invalidate(invalidate, widget->GetRootView());\n"
                       "  widget->LayoutRootViewIfNecessary();\n"
                       "  widget->GetRootView()->SchedulePaint();\n"
                       "}\n",
                       "browser_view.cc reload"))
    # The host must die before the window does (it owns a bubble widget).
    print("   " + edit(bvc, "  tab_search_bubble_host_.reset();\n",
                       "  tab_search_bubble_host_.reset();\n"
                       "  loafer_commandbar_host_.reset();\n",
                       "browser_view.cc teardown"))

    # 12b. Closing the last tab leaves an empty window rather than quitting
    #      (2026-09-22). Chromium closes a window whose strip empties;
    #      a blank placeholder keeps the window alive, and the sidebar leaves
    #      it out of the tab list so the window really does look empty.
    br = root + "/chrome/browser/ui/browser.cc"
    print("   " + edit(br, '#include "chrome/browser/ui/browser_window.h"\n',
                       '#include "chrome/browser/ui/browser_window.h"\n'
                       '#include "chrome/browser/ui/browser_tabstrip.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "url/url_constants.h"\n',
                       "browser.cc include"))
    # After upstream's touch-drag check (M156), which hands the close to
    # TabDragController and still goes first.
    print("   " + edit(br, "    return;\n"
                           "  }\n"
                           "\n"
                           "  // Note: even though the tab strip is empty, the call to Close() may not\n"
                           "  // result in closing this Browser. This can happen in the case of closing\n"
                           "  // the last Browser with ongoing downloads.\n"
                           "  window_->Close();\n"
                           "}\n",
                       "    return;\n"
                       "  }\n"
                       "\n"
                       "  // Loafer: the window outlives its last tab. closing_all() tells the two\n"
                       "  // cases apart -- the user closing one tab that happens to be the last,\n"
                       "  // versus the window itself going away and taking its tabs with it.\n"
                       "  // Normal windows only: a popup -- a sign-in page that closes itself\n"
                       "  // when done -- goes with its page, as in Chromium (LOAF-256).\n"
                       "  if (loafer::shell::KeepWindowOnLastTabClose() && GetType() == TYPE_NORMAL &&\n"
                       "      !IsDeleteScheduled() &&\n"
                       "      tab_strip_model_ && !tab_strip_model_->closing_all()) {\n"
                       "    // Not inline: this runs from inside the model's close operation, and\n"
                       "    // on some paths (Ctrl+W -> CloseSelectedTabs) the model holds its\n"
                       "    // re-entrancy guard, so adding a tab here is a CHECK failure. Add it\n"
                       "    // once the close has finished, if nothing else filled the strip or\n"
                       "    // closed the window in the meantime (LOAF-57).\n"
                       "    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(\n"
                       "        FROM_HERE, base::BindOnce(\n"
                       "                       [](base::WeakPtr<Browser> browser) {\n"
                       "                         if (!browser || browser->IsDeleteScheduled()) {\n"
                       "                           return;\n"
                       "                         }\n"
                       "                         // UnloadController also watches the strip, and\n"
                       "                         // took it emptying as the window closing. Say the\n"
                       "                         // close was cancelled, or the next time the strip\n"
                       "                         // empties it finishes that close and the window\n"
                       "                         // goes (LOAF-57: a second Ctrl+W).\n"
                       "                         UnloadController::From(browser.get())\n"
                       "                             ->CancelWindowClose();\n"
                       "                         if (!browser->tab_strip_model()->empty()) {\n"
                       "                           return;\n"
                       "                         }\n"
                       "                         // The marker URL, so the session never saves it\n"
                       "                         // (session_common_utils.cc, LOAF-59).\n"
                       "                         content::WebContents* blank =\n"
                       "                             chrome::AddAndReturnTabAt(\n"
                       "                                 browser.get(),\n"
                       "                                 loafer::shell::StartupPlaceholderURL(),\n"
                       "                                 -1, /*foreground=*/true);\n"
                       "                         loafer::shell::MarkPlaceholderTab(blank);\n"
                       "                       },\n"
                       "                       weak_factory_.GetWeakPtr()));\n"
                       "    return;\n"
                       "  }\n"
                       "  // Note: even though the tab strip is empty, the call to Close() may not\n"
                       "  // result in closing this Browser. This can happen in the case of closing\n"
                       "  // the last Browser with ongoing downloads.\n"
                       "  window_->Close();\n"
                       "}\n",
                       "browser.cc keep window on last tab"))

    # 12c. The system title bar does not match the shell; let Chromium draw
    #      the frame so the window is one piece (2026-09-22).
    bvp = root + "/chrome/browser/ui/browser_view_prefs.cc"
    print("   " + edit(bvp, "  registry->RegisterBooleanPref(prefs::kUseCustomChromeFrame,\n"
                            "                                GetCustomFramePrefDefault());\n",
                       "  // Loafer: the shell draws its own chrome, so a system title bar reads as\n"
                       "  // a foreign strip bolted to the top of the window.\n"
                       "  registry->RegisterBooleanPref(prefs::kUseCustomChromeFrame, true);\n",
                       "custom frame default"))

    # 12f. The page floats inside the window: a margin of window colour on
    #      every side (Arc/Zen framing, LOAF-40). M152 did this in
    #      ContentsLayoutManager, which upstream deleted in M153 along with the
    #      container view it laid out; the page view is now a direct child of
    #      BrowserView, placed by the tabbed layout, so the inset goes where
    #      that rect is built (LOAF-51). Not in fullscreen -- a coloured band
    #      around a video is not framing.
    tl = root + "/chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.cc"
    print("   " + edit(tl, "  auto& contents_layout =\n"
                           "      layout.AddChild(views().multi_contents_view,\n"
                           "                      gfx::Rect(content_left, params.visual_client_area.y(),\n"
                           "                                content_right - content_left,\n"
                           "                                params.visual_client_area.height()));\n",
                       "  gfx::Rect loafer_contents_rect(content_left, params.visual_client_area.y(),\n"
                       "                                 content_right - content_left,\n"
                       "                                 params.visual_client_area.height());\n"
                       "  // Loafer: the page floats in a margin of the space colour.\n"
                       "  if (loafer::shell::AlwaysCustomFrame() &&\n"
                       "      !is_fullscreen(layout_data_->window_state)) {\n"
                       "    const int m = loafer::shell::ContentMargin();\n"
                       "    // The docked sidebar has the room beside the page (LOAF-597).\n"
                       "    const int loafer_left =\n"
                       "        layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                IsParentedTo(views().vertical_tab_strip_region_view,\n"
                       "                             views().browser_view)\n"
                       "            ? LoaferSidebarSlide::PageMargin(\n"
                       "                  views().vertical_tab_strip_region_view,\n"
                       "                  horizontal_layout.vertical_tab_strip_width, m)\n"
                       "            : m;\n"
                       "    // Upstream slides the page 1 DIP under the sidebar on fractional\n"
                       "    // scales to hide a seam; with a margin there is no seam, and the\n"
                       "    // overlap would only make the left margin 1 DIP short.\n"
                       "    // Only against a strip with width: hidden (Ctrl+B, F11) it has none,\n"
                       "    // and neither has the seam the overlap hides (LOAF-98).\n"
                       "    const int overlap =\n"
                       "        layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                IsParentedTo(views().vertical_tab_strip_region_view,\n"
                       "                             views().browser_view) &&\n"
                       "                horizontal_layout.vertical_tab_strip_width > 0\n"
                       "            ? GetVerticalTabStripContentOverlap()\n"
                       "            : 0;\n"
                       "    // Windows' caption buttons sit in a strip above the page while\n"
                       "    // the sidebar is docked: the page starts that much lower\n"
                       "    // (LOAF-471). 0 elsewhere.\n"
                       "    LoaferSidebarPeek* const loafer_strip_peek =\n"
                       "        layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                views().vertical_tab_strip_region_view\n"
                       "            ? views().vertical_tab_strip_region_view->loafer_peek()\n"
                       "            : nullptr;\n"
                       "    const int loafer_top =\n"
                       "        loafer::shell::ContentTopMargin() +\n"
                       "        (loafer_strip_peek && !loafer_strip_peek->Hidden()\n"
                       "             ? loafer::shell::CaptionStripExtra()\n"
                       "             : 0);\n"
                       "    loafer_contents_rect.Inset(gfx::Insets::TLBR(\n"
                       "        loafer_top, loafer_left + overlap, m, m));\n"
                       "  }\n"
                       "  // ...with rounded corners, decided here with the margin on every pass:\n"
                       "  // square in fullscreen, where the page meets the screen's edges. Set\n"
                       "  // once at window creation, they stayed round in fullscreen and the\n"
                       "  // space colour showed in the corners of a video (LOAF-97).\n"
                       "  if (loafer::shell::AlwaysCustomFrame() && !in_glass_mode()) {\n"
                       "    const int radius = is_fullscreen(layout_data_->window_state)\n"
                       "                           ? 0\n"
                       "                           : loafer::shell::ContentCornerRadius();\n"
                       "    views().multi_contents_view->SetBackgroundRadii(\n"
                       "        radius > 0 ? gfx::RoundedCornersF(radius) : gfx::RoundedCornersF());\n"
                       "  }\n"
                       "  auto& contents_layout =\n"
                       "      layout.AddChild(views().multi_contents_view, loafer_contents_rect);\n",
                       "tabbed layout content margin"))

    # 12f'. A split (LOAF-112): upstream insets the two halves 8 px inside
    #       the card, on top of the margin -- 22 px at the window's edges.
    #       The margin is the inset now, and the gap between the halves is
    #       the divider, as wide as the margin (gen-split-view.py).
    print("   " + edit(tl, "    views().multi_contents_view->SetSplitViewInsets(contents_insets);\n",
                       "    // Loafer: the margin already frames each half (LOAF-112).\n"
                       "    views().multi_contents_view->SetSplitViewInsets(\n"
                       "        loafer::shell::AlwaysCustomFrame() ? gfx::Insets() : contents_insets);\n",
                       "tabbed layout: no split insets"))

    # 12g. (The page's rounded corners were set here, once, at window
    #      creation; they live with the margin in 12f now, which knows
    #      fullscreen -- LOAF-97.)

    # 12i. Two things made the margin read as a foreign border
    #      (2026-09-22): the widget's own background is painted with the
    #      toolbar colour, and a separator line is drawn across the top of the
    #      contents -- a seam from a layout that still had a toolbar above it.
    print("   " + edit(bvc, "  GetWidget()->SetBackgroundColor(kColorToolbar);\n",
                       "  // Loafer: SpacesService paints this in the active space's colour; the\n"
                       "  // toolbar colour here would repaint over it on every theme change.\n"
                       "  if (!loafer::shell::AlwaysCustomFrame()) {\n"
                       "    GetWidget()->SetBackgroundColor(kColorToolbar);\n"
                       "  }\n",
                       "browser_view.cc widget background"))
    tl = root + "/chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.cc"
    print("   " + edit(tl, "      info.multi_contents_separator = !suppress_separator && !has_infobar;\n"
                           "      info.top_container_separator = !suppress_separator && has_infobar;\n",
                       "      // Loafer: no seam across the top of a page that floats in a margin.\n"
                       "      const bool loafer_hides_separators =\n"
                       "          loafer::shell::AlwaysCustomFrame();\n"
                       "      info.multi_contents_separator =\n"
                       "          !loafer_hides_separators && !suppress_separator && !has_infobar;\n"
                       "      info.top_container_separator =\n"
                       "          !loafer_hides_separators && !suppress_separator && has_infobar;\n",
                       "no contents separator"))
    print("   " + edit(tl, '#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                       '#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"\n',
                       "tabbed layout include"))

    # 17. The hidden sidebar's peek (LOAF-78). Hidden, the region takes no
    #     width from the page; where it goes instead is the peek's to say:
    #     the hot zone in the left margin, or the sidebar where it would be
    #     docked, slid in over the page. As Chromium's expand-on-hover floats
    #     it, with the same shadow.
    print("   " + edit(tl, "    layout.AddChild(views().vertical_tab_strip_region_view,\n"
                           "                    vertical_tab_strip_bounds,\n"
                           "                    layout_data_->tab_strip_type == TabStripType::kVertical);\n",
                       "    if (LoaferSidebarPeek* peek =\n"
                       "            views().vertical_tab_strip_region_view->loafer_peek();\n"
                       "        peek && peek->Hidden()) {\n"
                       "      // The whole client height: upstream's top offset hides the strip\n"
                       "      // upward in fullscreen, which left the F11 peek 0px tall (LOAF-98);\n"
                       "      // windowed it is 0, and this is the same rect.\n"
                       "      vertical_tab_strip_bounds = peek->HiddenBounds(\n"
                       "          gfx::Rect(vertical_tab_strip_bounds.x(),\n"
                       "                    params.visual_client_area.y(),\n"
                       "                    views().vertical_tab_strip_region_view->loafer_docked_width(),\n"
                       "                    params.visual_client_area.height()),\n"
                       "          is_fullscreen(layout_data_->window_state)\n"
                       "              ? 0\n"
                       "              : loafer::shell::ContentMargin());\n"
                       "    }\n"
                       "    // A menu open in the sidebar that doesn't fit it reaches over the\n"
                       "    // page (LOAF-142): the region, and the sidebar page in it, that\n"
                       "    // much wider, over the page -- which was laid out above, beside\n"
                       "    // the sidebar's own width, and stays put. The region has a layer\n"
                       "    // above the page's, as for the peek.\n"
                       "    gfx::Rect loafer_region_bounds = vertical_tab_strip_bounds;\n"
                       "    if (const int overhang =\n"
                       "            views().vertical_tab_strip_region_view->loafer_menu_overhang()) {\n"
                       "      loafer_region_bounds.set_width(std::max(\n"
                       "          loafer_region_bounds.width(),\n"
                       "          std::min(loafer_region_bounds.width() + overhang,\n"
                       "                   params.visual_client_area.right() -\n"
                       "                       loafer_region_bounds.x())));\n"
                       "    }\n"
                       "    layout.AddChild(views().vertical_tab_strip_region_view,\n"
                       "                    loafer_region_bounds,\n"
                       "                    layout_data_->tab_strip_type == TabStripType::kVertical);\n"
                       "    // The sidebar's resize handle, over its end by the page (LOAF-86,\n"
                       "    // LOAF-597); away while a menu reaches over the page there. Laid\n"
                       "    // out with the region, in the same pass, so it keeps up with a drag.\n"
                       "    // Placed a task later, it trailed the sidebar's edge (seen in a test).\n"
                       "    if (LoaferSidebarPeek* peek =\n"
                       "            views().vertical_tab_strip_region_view->loafer_peek();\n"
                       "        peek && peek->resize_handle()) {\n"
                       "      const int loafer_handle =\n"
                       "          views().vertical_tab_strip_region_view->loafer_handle_width();\n"
                       "      layout.AddChild(\n"
                       "          peek->resize_handle(),\n"
                       "          gfx::Rect(vertical_tab_strip_bounds.right() - loafer_handle,\n"
                       "                    vertical_tab_strip_bounds.y(), loafer_handle,\n"
                       "                    vertical_tab_strip_bounds.height()),\n"
                       "          !peek->Hidden() && !is_fullscreen(layout_data_->window_state) &&\n"
                       "              !views()\n"
                       "                   .vertical_tab_strip_region_view->loafer_menu_overhang());\n"
                       "    }\n",
                       "peek bounds"))
    print("   " + edit(tl, "    if (vertical_tabs_bottom_corner_amount > 0.0) {\n"
                           "      shadow_frame->SetShadowCornerRadius(vertical_tabs_bottom_corner_size);\n"
                           "      shadow_frame->SetShadowOpacity(vertical_tabs_bottom_corner_amount);\n"
                           "      shadow_frame->SetShadowVisible(true);\n"
                           "    } else {\n",
                       "    LoaferSidebarPeek* const loafer_peek =\n"
                       "        views().vertical_tab_strip_region_view->loafer_peek();\n"
                       "    if (loafer_peek && loafer_peek->Hidden() &&\n"
                       "        loafer_peek->IsPeeking()) {\n"
                       "      // The peek floats over the page, rounded as the page is. In F11\n"
                       "      // it is square on the screen's side, and the shadow, drawn over\n"
                       "      // the card's edge, would darken that corner: square too\n"
                       "      // (LOAF-205).\n"
                       "      shadow_frame->SetShadowCornerRadius(\n"
                       "          is_fullscreen(layout_data_->window_state)\n"
                       "              ? 0\n"
                       "              : loafer::shell::ContentCornerRadius());\n"
                       "      // A theme's hard shadow is the peek's own (LOAF-597).\n"
                       "      shadow_frame->SetShadowOpacity(\n"
                       "          loafer_peek->HasHardShadow() ? 0.0 : 1.0);\n"
                       "      shadow_frame->SetShadowVisible(true);\n"
                       "    } else if (vertical_tabs_bottom_corner_amount > 0.0) {\n"
                       "      shadow_frame->SetShadowCornerRadius(vertical_tabs_bottom_corner_size);\n"
                       "      shadow_frame->SetShadowOpacity(vertical_tabs_bottom_corner_amount);\n"
                       "      shadow_frame->SetShadowVisible(true);\n"
                       "    } else {\n",
                       "peek shadow"))

    # 12n. The sidebar region is see-through (LOAF-73): the window's own
    #      background -- a gradient space's gradient -- runs behind the
    #      sidebar and around the page in one piece. The region view's
    #      constructor clears its fill, but this layout sets the fill again on
    #      every pass (the frame colour, or glass mode's fade), so the
    #      constructor's change never survived to the first paint: the sidebar
    #      stood on the default frame colour. Found with a paint-time log.
    #      Zeroing the frame colour's opacity, as glass mode does, also takes
    #      the outline and the cutouts with it.
    print("   " + edit(tl, "    if (in_glass_mode()) {\n"
                           "      if (!is_fullscreen(layout_data_->window_state)) {\n"
                           "        frame_color.opacity = 0.0f;\n"
                           "      }\n",
                       "    if (base::FeatureList::IsEnabled(kLoaferShell)) {\n"
                       "      // Loafer: the region is see-through; the window's background\n"
                       "      // shows behind the sidebar page (LOAF-73). As glass mode does\n"
                       "      // it, so the rest of this layout follows: the outline, whose\n"
                       "      // opacity is scaled by the frame colour's (a hairline down the\n"
                       "      // sidebar's edge otherwise), and the cutouts.\n"
                       "      frame_color.opacity = 0.0f;\n"
                       "      vertical_tabs_background->SetPrimaryColor(frame_color);\n"
                       "    } else if (in_glass_mode()) {\n"
                       "      if (!is_fullscreen(layout_data_->window_state)) {\n"
                       "        frame_color.opacity = 0.0f;\n"
                       "      }\n",
                       "see-through sidebar region"))

    # 12j. The margin the page floats in behaves like a title bar: dragging it
    #      moves the window, double-click maximises (2026-09-22). It is
    #      inside the client area, so without this it is just dead space.
    print("   " + edit(bvc, "int BrowserView::NonClientHitTest(const gfx::Point& point) {\n",
                       "int BrowserView::NonClientHitTest(const gfx::Point& point) {\n"
                       "  // Loafer: the whole coloured band is window chrome -- anywhere that\n"
                       "  // is neither the page nor the sidebar. Keyed off those two views\n"
                       "  // rather than the contents container, because the container's own\n"
                       "  // children covered most of the band and left only a sliver draggable.\n"
                       "  if (loafer::shell::AlwaysCustomFrame() && multi_contents_view_) {\n"
                       "    // Leave the outer few pixels alone so the frame keeps its resize\n"
                       "    // edges; HTCAPTION there would make the window unresizable.\n"
                       "    constexpr int kResizeEdge = 6;\n"
                       "    // |point| arrives in the parent's (the frame's) coordinates, as the\n"
                       "    // rest of this function knows; the frame draws its shadow around\n"
                       "    // BrowserView, so without this every check below was 16px right and\n"
                       "    // 10px low -- the drag strip sat partly in the shadow above the\n"
                       "    // window (LOAF-61).\n"
                       "    gfx::Point in_bv(point);\n"
                       "    views::View::ConvertPointToTarget(parent(), this, &in_bv);\n"
                       "    // The window's rounded corners resize diagonally where they're\n"
                       "    // drawn (LOAF-353): upstream's corner zones lie out in the frame's\n"
                       "    // shadow, at the window box's square corner, beyond the curve. On\n"
                       "    // the curve, and the same 6 px inside it the edges keep, it's the\n"
                       "    // corner's resize; past that, the sidebar, the page or the margin.\n"
                       "    // Only Linux's frame knows it's tiled (LOAF-474).\n"
                       "    bool tiled = false;\n"
                       "#if BUILDFLAG(IS_LINUX)\n"
                       "    tiled = browser_widget() && browser_widget()->tiled();\n"
                       "#endif\n"
                       "    if (browser_widget() && !tiled &&\n"
                       "        !IsMaximized() && !IsFullscreen() && CanResize()) {\n"
                       "      const int radius = loafer::shell::WindowCornerRadius();\n"
                       "      const gfx::Rect box = GetLocalBounds();\n"
                       "      const bool left = in_bv.x() < box.x() + radius;\n"
                       "      const bool right = in_bv.x() >= box.right() - radius;\n"
                       "      const bool top = in_bv.y() < box.y() + radius;\n"
                       "      const bool bottom = in_bv.y() >= box.bottom() - radius;\n"
                       "      if (radius > kResizeEdge && box.Contains(in_bv) &&\n"
                       "          (left || right) && (top || bottom)) {\n"
                       "        const gfx::PointF centre(left ? box.x() + radius : box.right() - radius,\n"
                       "                                 top ? box.y() + radius : box.bottom() - radius);\n"
                       "        const gfx::PointF at(in_bv.x() + 0.5f, in_bv.y() + 0.5f);\n"
                       "        if ((at - centre).Length() > radius - kResizeEdge) {\n"
                       "          return top ? (left ? HTTOPLEFT : HTTOPRIGHT)\n"
                       "                     : (left ? HTBOTTOMLEFT : HTBOTTOMRIGHT);\n"
                       "        }\n"
                       "      }\n"
                       "    }\n"
                       "    gfx::Rect draggable = GetLocalBounds();\n"
                       "    // Not at the top (LOAF-61): the restored window's client-side\n"
                       "    // frame draws its shadow above BrowserView, and the top resize\n"
                       "    // edge lives there; inside, it only halved the 14px strip that\n"
                       "    // drags the window.\n"
                       "    draggable.Inset(gfx::Insets::TLBR(0, kResizeEdge, kResizeEdge,\n"
                       "                                      kResizeEdge));\n"
                       "    if (draggable.Contains(in_bv)) {\n"
                       "      gfx::Point in_page(in_bv);\n"
                       "      views::View::ConvertPointToTarget(this, multi_contents_view_,\n"
                       "                                        &in_page);\n"
                       "      bool over = multi_contents_view_->HitTestPoint(in_page);\n"
                       "      if (!over && vertical_tab_strip_region_view_ &&\n"
                       "          vertical_tab_strip_region_view_->GetVisible()) {\n"
                       "        gfx::Point in_side(in_bv);\n"
                       "        views::View::ConvertPointToTarget(\n"
                       "            this, vertical_tab_strip_region_view_, &in_side);\n"
                       "        over = vertical_tab_strip_region_view_->HitTestPoint(in_side);\n"
                       "        // The resize handle lies over it (LOAF-86, LOAF-597): its own,\n"
                       "        // not the window's to move.\n"
                       "        const bool on_handle = LoaferResizeHandle::IsAt(this, in_bv);\n"
                       "        // The sidebar's own top strip drags too (LOAF-61): its page\n"
                       "        // marks it app-region: drag, buttons excepted.\n"
                       "        if (over && !on_handle) {\n"
                       "          if (LoaferSidebarWebView* sidebar = LoaferSidebarWebView::FindIn(\n"
                       "                  vertical_tab_strip_region_view_)) {\n"
                       "            gfx::Point in_sidebar(in_bv);\n"
                       "            views::View::ConvertPointToTarget(this, sidebar, &in_sidebar);\n"
                       "            if (sidebar->IsDraggableAt(in_sidebar)) {\n"
                       "              return HTCAPTION;\n"
                       "            }\n"
                       "          }\n"
                       "        }\n"
                       "      }\n"
                       "      // A popup's bar drags the window too, its buttons excepted\n"
                       "      // (LOAF-268).\n"
                       "      if (LoaferPopupBar* bar = LoaferPopupBar::FindIn(this);\n"
                       "          !over && bar && bar->GetVisible()) {\n"
                       "        gfx::Point in_bar(in_bv);\n"
                       "        views::View::ConvertPointToTarget(this, bar, &in_bar);\n"
                       "        over = bar->IsButtonAt(in_bar);\n"
                       "      }\n"
                       "      if (!over) {\n"
                       "        return HTCAPTION;\n"
                       "      }\n"
                       "    }\n"
                       "  }\n",
                       "browser_view.cc margin is caption"))

    # 12j'. ...and the sidebar page's drag strip must reach that hit test at
    #       all: without this the page's own native window takes the mouse
    #       events first. As BrowserView already does for web-app draggable
    #       regions, and WebUIBubbleDialogView for its WebUI (LOAF-61).
    print("   " + edit(bvc, "bool BrowserView::ShouldDescendIntoChildForEventHandling(\n"
                            "    gfx::NativeView child,\n"
                            "    const gfx::Point& location) {\n",
                       "bool BrowserView::ShouldDescendIntoChildForEventHandling(\n"
                       "    gfx::NativeView child,\n"
                       "    const gfx::Point& location) {\n"
                       "  // Loafer: the sidebar's drag strip is window caption, not page; and\n"
                       "  // its resize handle lies over the page (LOAF-597).\n"
                       "  if (loafer::shell::AlwaysCustomFrame()) {\n"
                       "    gfx::Point in_view(location);\n"
                       "    views::View::ConvertPointToTarget(GetWidget()->GetRootView(), this,\n"
                       "                                      &in_view);\n"
                       "    if (LoaferResizeHandle::IsAt(this, in_view)) {\n"
                       "      return false;\n"
                       "    }\n"
                       "    if (LoaferSidebarWebView* sidebar =\n"
                       "            LoaferSidebarWebView::FindIn(vertical_tab_strip_region_view_)) {\n"
                       "      gfx::Point in_sidebar(location);\n"
                       "      views::View::ConvertPointToTarget(GetWidget()->GetRootView(), sidebar,\n"
                       "                                        &in_sidebar);\n"
                       "      if (sidebar->IsDraggableAt(in_sidebar)) {\n"
                       "        return false;\n"
                       "      }\n"
                       "    }\n"
                       "  }\n",
                       "browser_view.cc sidebar drag claims events"))
    print("   " + edit(bvc, '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_loading_line.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_popup_bar.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_resize_handle.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"\n',
                       "browser_view.cc sidebar include"))

    # 12k. Those two little arcs where the sidebar meets the top and bottom
    #      edges are upstream's floating corners, which blend a page sitting
    #      flush against the vertical tab strip. The page floats in a margin,
    #      so they are stranded decorations (LOAF-55). They have to be turned
    #      off where the tabbed layout decides their visibility: it does so on
    #      every layout pass, so the one-time SetVisible(false) in
    #      browser_view.cc that LOAF-40 used was undone by the first relayout
    #      (a click was enough) and never actually held.
    for which in ("top", "bottom"):
        print("   " + edit(tl, f"    const bool {which}_corner_visible =\n"
                               f"        layout_data_->tab_strip_type == TabStripType::kVertical &&\n",
                           f"    const bool {which}_corner_visible =\n"
                           f"        !loafer::shell::AlwaysCustomFrame() &&\n"
                           f"        layout_data_->tab_strip_type == TabStripType::kVertical &&\n",
                           f"tabbed layout no {which} floating corner"))

    # 12l. Start with an empty window, not a "New tab" tab
    #      (2026-09-23, LOAF-65). Startup needs at least one tab and uses the
    #      new tab page twice over -- as the tab when no session is restored,
    #      and as the fallback when the list comes out empty. Under the shell
    #      that becomes the same blank placeholder a window keeps when its
    #      last tab closes: hidden from the sidebar, and a real tab the moment
    #      it navigates. That tab was also the chrome://newtab/ behind the
    #      "incorrect profile type" log spam (LOAF-58).
    stp = root + "/chrome/browser/ui/startup/startup_tab_provider.cc"
    print("   " + edit(stp, '#include "chrome/common/webui_url_constants.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/common/webui_url_constants.h"\n',
                       "startup_tab_provider include"))
    print("   " + edit(stp, "  if (!pref.ShouldRestoreLastSession()) {\n"
                            "    tabs.emplace_back(chrome::ChromeUINewTabURLAsGURL());\n"
                            "  }\n",
                       "  if (!pref.ShouldRestoreLastSession()) {\n"
                       "    // Loafer: an empty window, not the new tab page (LOAF-65).\n"
                       "    tabs.emplace_back(loafer::shell::KeepWindowOnLastTabClose()\n"
                       "                          ? loafer::shell::StartupPlaceholderURL()\n"
                       "                          : chrome::ChromeUINewTabURLAsGURL());\n"
                       "  }\n",
                       "startup tab: placeholder"))
    sbc = root + "/chrome/browser/ui/startup/startup_browser_creator_impl.cc"
    print("   " + edit(sbc, '#include "url/origin.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/link_window.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "url/origin.h"\n',
                       "startup_browser_creator include"))
    print("   " + edit(sbc, "    Navigate(&params);\n"
                            "    first_tab = false;\n",
                       "    Navigate(&params);\n"
                       "    // Loafer: startup's own blank tab is the empty-window placeholder.\n"
                       "    if (loafer::shell::IsStartupPlaceholderURL(tab.url)) {\n"
                       "      loafer::shell::MarkPlaceholderTab(\n"
                       "          params.navigated_or_inserted_contents);\n"
                       "    }\n"
                       "    first_tab = false;\n",
                       "startup tab: mark placeholder"))
    # Links from other apps in a small window (LOAF-504): the URLs a second
    # launch hands to the running browser open in link windows, not tabs,
    # with the switch on (link_window.cc says when). The first launch is
    # left as it is for now.
    print("   " + edit(sbc, "  StartupTabs tabs = std::move(result.tabs);\n",
                       "  StartupTabs tabs = std::move(result.tabs);\n"
                       "\n"
                       "  // Loafer (LOAF-504): a link from another app, in a small window.\n"
                       "  if (process_startup == chrome::startup::IsProcessStartup::kNo &&\n"
                       "      result.launch_result == LaunchResult::kWithGivenUrls &&\n"
                       "      !is_incognito_or_guest && !tabs.empty() &&\n"
                       "      loafer::shell::WantsLinkWindows(*command_line_)) {\n"
                       "    std::vector<GURL> urls;\n"
                       "    for (const StartupTab& tab : tabs) {\n"
                       "      urls.push_back(tab.url);\n"
                       "    }\n"
                       "    if (loafer::shell::OpenLinkWindows(profile_, urls, *command_line_)) {\n"
                       "      return;\n"
                       "    }\n"
                       "  }\n",
                       "startup: links from other apps in a link window"))
    print("   " + edit(sbc, "           ? StartupTabs({StartupTab(chrome::ChromeUINewTabURLAsGURL())})\n",
                       "           ? StartupTabs({StartupTab(\n"
                       "                 loafer::shell::KeepWindowOnLastTabClose()\n"
                       "                     ? loafer::shell::StartupPlaceholderURL()\n"
                       "                     : chrome::ChromeUINewTabURLAsGURL())})\n",
                       "startup fallback: placeholder"))
    #      ...and the fourth: a post-crash launch (no restore, "Restore
    #      pages?" instead, LOAF-89), an incognito or a guest one opened the
    #      new tab page by name. Rewritten to about:blank it was a listed
    #      "loafer://newtab" tab, and with "Restore pages?" dismissed it was
    #      saved and came back on every launch (LOAF-480).
    print("   " + edit(sbc, "    return {StartupTabs({StartupTab(chrome::ChromeUINewTabURLAsGURL())}),\n"
                            "            launch_result};\n",
                       "    // Loafer: the empty window, not the new tab page (LOAF-480).\n"
                       "    return {StartupTabs({StartupTab(\n"
                       "                loafer::shell::KeepWindowOnLastTabClose()\n"
                       "                    ? loafer::shell::StartupPlaceholderURL()\n"
                       "                    : chrome::ChromeUINewTabURLAsGURL())}),\n"
                       "            launch_result};\n",
                       "post-crash startup: placeholder"))

    # 12m. Continue where you left off, by default (2026-09-23,
    #      LOAF-59). A default, not a forced value: it applies only until the
    #      user picks a startup option in Settings. The file sits in a low
    #      layer (chrome/browser/prefs), so no Loafer include here.
    ssp = root + "/chrome/browser/prefs/session_startup_pref.cc"
    # M157 put an Android case between the feature's check and the #endif.
    print("   " + edit(ssp, "  }\n"
                            "#endif\n"
                            "  return SessionStartupPref::DEFAULT;\n"
                            "#endif\n",
                       "  }\n"
                       "#endif\n"
                       "  // Loafer: tabs outlive a restart; only closing one closes it.\n"
                       "  return SessionStartupPref::LAST;\n"
                       "#endif\n",
                       "startup default: continue session"))
    #      ...and the empty-window placeholder is never saved, so it never
    #      comes back as a stray blank tab or shows in "recently closed". It
    #      is recognised by the marker fragment of
    #      loafer::shell::StartupPlaceholderURL() (placeholder_tab.cc);
    #      chrome/browser/sessions is below the UI layer, so the fragment is
    #      spelled out rather than included.
    scu = root + "/chrome/browser/sessions/session_common_utils.cc"
    print("   " + edit(scu, "bool ShouldTrackURLForRestore(const GURL& url) {\n"
                            "  return url.is_valid() && !(url.SchemeIs(content::kChromeUIScheme) &&\n",
                       "bool ShouldTrackURLForRestore(const GURL& url) {\n"
                       "  // Loafer: the empty-window placeholder, about:blank#loafer-start.\n"
                       "  if (url.IsAboutBlank() && url.ref() == \"loafer-start\") {\n"
                       "    return false;\n"
                       "  }\n"
                       "  return url.is_valid() && !(url.SchemeIs(content::kChromeUIScheme) &&\n",
                       "session: skip the placeholder"))

    #      ...and when there is nothing to restore (a fresh profile, or a
    #      session that held only the placeholder), session restore opens a
    #      window with the new tab page itself. That is a third new-tab-page
    #      fallback besides the two in 12l; it opens the placeholder too, and
    #      SpacesService marks any tab inserted on that URL.
    sr = root + "/chrome/browser/sessions/session_restore.cc"
    print("   " + edit(sr, "        // may not add a tab. Open the new tab page.\n"
                           "        startup_tabs_.emplace_back(chrome::ChromeUINewTabURLAsGURL());\n",
                       "        // may not add a tab. Open the new tab page.\n"
                       "        // Loafer: an empty window instead -- the placeholder URL of\n"
                       "        // loafer::shell::StartupPlaceholderURL() (LOAF-59, LOAF-65).\n"
                       "        startup_tabs_.emplace_back(GURL(\"about:blank#loafer-start\"));\n",
                       "session restore: empty fallback"))
    #      ...and "Restore pages?" after a post-crash launch replaces the
    #      window's lone tab when it's the new tab page; that tab is the
    #      placeholder now (LOAF-480), so a lone placeholder counts too.
    print("   " + edit(sr, "  return active_tab->GetURL() == chrome::ChromeUINewTabURLAsGURL() ||\n",
                       "  // Loafer: or the empty-window placeholder, about:blank#loafer-start\n"
                       "  // (LOAF-480).\n"
                       "  if (active_tab->GetURL().IsAboutBlank() &&\n"
                       "      active_tab->GetURL().ref() == \"loafer-start\") {\n"
                       "    return true;\n"
                       "  }\n"
                       "  return active_tab->GetURL() == chrome::ChromeUINewTabURLAsGURL() ||\n",
                       "crash restore: replaces a lone placeholder"))
    #      A restart opens one window (2026-09-25, LOAF-129). Normal
    #      windows share one list of tabs, so however many were open, the
    #      next launch merges them: every tab into the window that was
    #      active (or the first), in the shared order each tab saved as
    #      "loafer.order" (SpacesService::kOrderExtraDataKey), that window's
    #      selected tab still selected -- so it reopens on the space it was
    #      showing. A second window is opened by hand when wanted. Crash
    #      restores go through here too. No Loafer include: this file is in
    #      the sessions layer.
    print("   " + edit(sr, "#include <algorithm>\n",
                       "#include <algorithm>\n#include <limits>\n",
                       "session restore: limits include"))
    print("   " + edit(sr, "    PruneWindows(windows);\n",
                       "    PruneWindows(windows);\n"
                       "    MergeLoaferWindows(windows, active_window_id);\n",
                       "session restore: one window"))
    print("   " + edit(sr, "  BrowserWindowInterface* ProcessSessionWindows(\n",
                       "  // Loafer (LOAF-129): see the call in ProcessSessionWindows.\n"
                       "  static void MergeLoaferWindows(\n"
                       "      std::vector<std::unique_ptr<sessions::SessionWindow>>* windows,\n"
                       "      SessionID active_window_id) {\n"
                       "    sessions::SessionWindow* into = nullptr;\n"
                       "    for (const auto& window : *windows) {\n"
                       "      if (window->type == sessions::SessionWindow::TYPE_NORMAL &&\n"
                       "          (!into || window->window_id == active_window_id)) {\n"
                       "        into = window.get();\n"
                       "      }\n"
                       "    }\n"
                       "    if (!into) {\n"
                       "      return;\n"
                       "    }\n"
                       "    const sessions::SessionTab* selected =\n"
                       "        into->selected_tab_index >= 0 &&\n"
                       "                into->selected_tab_index <\n"
                       "                    static_cast<int>(into->tabs.size())\n"
                       "            ? into->tabs[into->selected_tab_index].get()\n"
                       "            : nullptr;\n"
                       "    for (auto it = windows->begin(); it != windows->end();) {\n"
                       "      sessions::SessionWindow* window = it->get();\n"
                       "      if (window == into ||\n"
                       "          window->type != sessions::SessionWindow::TYPE_NORMAL) {\n"
                       "        ++it;\n"
                       "        continue;\n"
                       "      }\n"
                       "      for (auto& tab : window->tabs) {\n"
                       "        tab->window_id = into->window_id;\n"
                       "        into->tabs.push_back(std::move(tab));\n"
                       "      }\n"
                       "      for (auto& group : window->tab_groups) {\n"
                       "        into->tab_groups.push_back(std::move(group));\n"
                       "      }\n"
                       "      for (auto& split : window->split_tabs) {\n"
                       "        into->split_tabs.push_back(std::move(split));\n"
                       "      }\n"
                       "      it = windows->erase(it);\n"
                       "    }\n"
                       "    // Pinned first, as a strip keeps them; then the shared order. A tab\n"
                       "    // saved without one keeps its place after those that have it.\n"
                       "    const auto key = [](const sessions::SessionTab& tab) {\n"
                       "      double order = std::numeric_limits<double>::max();\n"
                       "      auto found = tab.extra_data.find(\"loafer.order\");\n"
                       "      if (found != tab.extra_data.end()) {\n"
                       "        base::StringToDouble(found->second, &order);\n"
                       "      }\n"
                       "      return order;\n"
                       "    };\n"
                       "    std::stable_sort(into->tabs.begin(), into->tabs.end(),\n"
                       "                     [&](const auto& a, const auto& b) {\n"
                       "                       if (a->pinned != b->pinned) {\n"
                       "                         return a->pinned;\n"
                       "                       }\n"
                       "                       return key(*a) < key(*b);\n"
                       "                     });\n"
                       "    into->selected_tab_index = 0;\n"
                       "    for (size_t i = 0; i < into->tabs.size(); ++i) {\n"
                       "      into->tabs[i]->tab_visual_index = static_cast<int>(i);\n"
                       "      if (into->tabs[i].get() == selected) {\n"
                       "        into->selected_tab_index = static_cast<int>(i);\n"
                       "      }\n"
                       "    }\n"
                       "  }\n"
                       "\n"
                       "  BrowserWindowInterface* ProcessSessionWindows(\n",
                       "session restore: merging windows"))

    # 11b. Android (LMOB-6): the ad blocker's prefs, which desktop registers
    #      through the shell's, and its header outside the desktop includes.
    print("   " + edit(prefs, '#include "chrome/browser/prefs/browser_prefs.h"\n',
                       '#include "chrome/browser/prefs/browser_prefs.h"\n'
                       '\n'
                       '#include "chrome/browser/ui/loafer/adblock/adblock_service.h"\n',
                       "browser_prefs: ad blocker include"))
    print("   " + edit(prefs, "  HostContentSettingsMap::RegisterProfilePrefs(registry);\n",
                       "  HostContentSettingsMap::RegisterProfilePrefs(registry);\n"
                       "#if BUILDFLAG(IS_ANDROID)  // the shell registers it on desktop\n"
                       "  loafer::adblock::RegisterProfilePrefs(registry);\n"
                       "#endif\n",
                       "browser_prefs: ad blocker profile prefs on Android"))
    # 12. local-state pref.
    print("   " + edit(prefs, '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       '#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       "browser_prefs shortcuts include"))
    print("   " + edit(prefs, "  chrome_urls::RegisterPrefs(registry);\n",
                       "  chrome_urls::RegisterPrefs(registry);\n"
                       "#if !BUILDFLAG(IS_ANDROID)  // the desktop shell's (LOAF-426)\n"
                       "  loafer::shortcuts::RegisterLocalStatePrefs(registry);\n"
                       "  loafer::shell::RegisterLocalStatePrefs(registry);\n"
                       "#else  // the ad blocker's alone; the shell registers it on desktop\n"
                       "  loafer::adblock::RegisterLocalStatePrefs(registry);\n"
                       "#endif\n",
                       "browser_prefs local state"))
    print("   " + edit(prefs, '#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"\n',
                       "browser_prefs shell include"))

    # 13. The handlers of Loafer's Shortcuts, Web Store and Widevine blocks,
    #     built with Chromium's settings handlers; used by Loafer's own
    #     Settings page (LOAF-191).
    sbuild = root + "/chrome/browser/ui/webui/settings/BUILD.gn"
    print("   " + edit(sbuild, '    "on_startup_handler.cc",\n',
                       '    "loafer_shortcuts_handler.cc",\n'
                       '    "loafer_shortcuts_handler.h",\n'
                       '    "loafer_webstore_handler.cc",\n'
                       '    "loafer_webstore_handler.h",\n'
                       '    "loafer_widevine_handler.cc",\n'
                       '    "loafer_widevine_handler.h",\n'
                       '    "on_startup_handler.cc",\n',
                       "settings BUILD.gn handler"))
    sui = root + "/chrome/browser/ui/webui/settings/settings_ui.cc"
    # Settings > Downloads' "Show downloads when they're done" switched the
    # download bubble's partial view, which Loafer never opens (LOAF-83):
    # hidden, as ChromeOS hides it.
    print("   " + edit(sui, "#else\n"
                            "  const bool download_bubble_controlled_by_pref = true;\n"
                            "#endif\n",
                       "#else\n"
                       "  // Loafer (LOAF-83): no download bubble, so no switch for it.\n"
                       "  const bool download_bubble_controlled_by_pref = false;\n"
                       "#endif\n",
                       "settings: no download bubble switch"))
    # Loafer's Shortcuts, Web Store and Widevine blocks, their handlers and
    # strings, moved to Loafer's own Settings page (LOAF-191): the handlers
    # are still built here, and added to that page's WebUI.
    prov = root + "/chrome/browser/ui/webui/settings/settings_localized_strings_provider.cc"

    # 13b. Settings > About: Loafer's own version first, then Chromium's
    #      (LOAF-170). kLoaferVersion is written by scripts/build.sh before
    #      each build (0.MINOR.BUILD and the commit). The user agent and
    #      everything else sites see keep Chromium's version.
    print("   " + edit(prov, '#include "base/strings/utf_string_conversions.h"\n',
                       '#include "base/strings/strcat.h"\n'
                       '#include "base/strings/utf_string_conversions.h"\n'
                       '#include "base/version_info/version_info.h"\n'
                       '#include "chrome/browser/ui/loafer/loafer_version.h"\n',
                       "about: version includes"))
    print("   " + edit(prov, "  std::u16string browser_version = VersionUI::GetAnnotatedVersionStringForUi();\n",
                       "  // Loafer (LOAF-170): \"Loafer 0.1.47 (a7e7f28) \u00b7 Chromium 154.0.8037.57\".\n"
                       "  std::u16string browser_version = base::StrCat(\n"
                       "      {u\"Loafer \", kLoaferVersion, u\" \\u00b7 Chromium \",\n"
                       "       base::UTF8ToUTF16(version_info::GetVersionNumber()),\n"
                       "       version_info::IsOfficialBuild() ? u\"\" : u\" (Dev build)\"});\n",
                       "about: Loafer's version"))

    # 14. the native toolbar is a window feature the shell can turn
    #     off, decided in the same place fullscreen decides it.
    wfc = root + "/chrome/browser/ui/window_feature_controller/window_feature_controller.cc"
    print("   " + edit(wfc, '#include "chrome/browser/ui/fullscreen/browser_window_fullscreen_controller.h"\n',
                       '#include "chrome/browser/ui/fullscreen/browser_window_fullscreen_controller.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       "window_feature_controller include"))
    print("   " + edit(wfc, "    case WindowFeature::kFeatureTabStrip:\n"
                            "    case WindowFeature::kFeatureToolbar:\n"
                            "    case WindowFeature::kFeatureLocationBar:\n"
                            "      return check_can_support || !IsFullscreen();\n"
                            "    case WindowFeature::kFeatureTitleBar:\n",
                       "    case WindowFeature::kFeatureTabStrip:\n"
                       "      return check_can_support || !IsFullscreen();\n"
                       "    case WindowFeature::kFeatureToolbar:\n"
                       "    case WindowFeature::kFeatureLocationBar:\n"
                       "      // Loafer: the shell hides the native toolbar row (Alt+T toggles) the\n"
                       "      // same way fullscreen does, so every consumer already copes.\n"
                       "      return check_can_support ||\n"
                       "             (!IsFullscreen() && !loafer::shell::ToolbarHidden());\n"
                       "    case WindowFeature::kFeatureTitleBar:\n",
                       "window_feature_controller toolbar"))
    print("   " + edit(wfc, "    case WindowFeature::kFeatureBookmarkBar:\n"
                            "      return true;\n"
                            "    case WindowFeature::kFeatureTabStrip:\n",
                       "    case WindowFeature::kFeatureBookmarkBar:\n"
                       "      // Loafer: with the toolbar row hidden the detached bookmarks bar on\n"
                       "      // the new-tab page would be the only thing left up there; hide it too.\n"
                       "      return check_can_support || !loafer::shell::ToolbarHidden();\n"
                       "    case WindowFeature::kFeatureTabStrip:\n",
                       "window_feature_controller bookmark bar"))

    # 14b. Popup windows in Loafer's look (LOAF-268): a website's popup
    #      (TYPE_POPUP) wears Loafer's frame, with its own bar -- the dots,
    #      the address, site controls and "Open as a tab"
    #      (views/frame/loafer_popup_bar.*) -- and its page as a rounded card
    #      in the margin. Chromium's title strip and popup location bar go;
    #      the bar shows the same address from the same model.
    print("   " + edit(wfc, "    case WindowFeature::kFeatureTitleBar:\n"
                            "    case WindowFeature::kFeatureLocationBar:\n"
                            "      return check_can_support || (!IsFullscreen() && !is_trusted_source_);\n",
                       "    case WindowFeature::kFeatureTitleBar:\n"
                       "    case WindowFeature::kFeatureLocationBar:\n"
                       "      // Loafer (LOAF-268): Loafer's popup bar shows the address and\n"
                       "      // the window needs no title strip.\n"
                       "      if (browser_type_ == BrowserWindowInterface::Type::TYPE_POPUP &&\n"
                       "          loafer::shell::AlwaysCustomFrame()) {\n"
                       "        return check_can_support;\n"
                       "      }\n"
                       "      return check_can_support || (!IsFullscreen() && !is_trusted_source_);\n",
                       "window_feature_controller popup bar"))

    print("   " + edit(bvc, "  infobar_container_ =\n"
                            "      AddChildView(std::make_unique<InfoBarContainerView>(this));\n",
                       "  infobar_container_ =\n"
                       "      AddChildView(std::make_unique<InfoBarContainerView>(this));\n"
                       "\n"
                       "  // Loafer (LOAF-278): the loading line in the margin above the page,\n"
                       "  // over the page's layer in F11.\n"
                       "  if (LoaferLoadingLine::WantsLine(browser_.get())) {\n"
                       "    AddChildView(std::make_unique<LoaferLoadingLine>(this));\n"
                       "  }\n"
                       "\n"
                       "  // Loafer (LOAF-268): a website's popup gets Loafer's bar.\n"
                       "  if (LoaferPopupBar::WantsBar(browser_.get())) {\n"
                       "    AddChildView(std::make_unique<LoaferPopupBar>(this));\n"
                       "  }\n",
                       "browser_view.cc popup bar"))
    # Switching tabs cross-fades the page (LOAF-344): a view of Loafer's
    # just above the page's card keeps the old page's layers and fades them
    # out over the new one (loafer_tab_fade.cc). Made only with motion on, so
    # under --loafer-no-animations a switch copies no layer at all. Taken
    # before the card lets go of the pages on screen; a switch between a
    # split's halves never gets here (change_tab_contents is false).
    print("   " + edit(bvc, '#include "chrome/browser/ui/views/frame/multi_contents_view.h"\n',
                       '#include "chrome/browser/ui/views/frame/multi_contents_view.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_tab_fade.h"\n',
                       "browser_view.cc tab fade include"))
    print("   " + edit(bvc, "  set_contents_view(multi_contents_view_);\n",
                       "  set_contents_view(multi_contents_view_);\n"
                       "\n"
                       "  // Loafer (LOAF-344): the last page, fading out over the next.\n"
                       "  if (LoaferTabFade::WantsFade(browser_.get())) {\n"
                       "    AddChildView(std::make_unique<LoaferTabFade>(this));\n"
                       "  }\n",
                       "browser_view.cc tab fade view"))
    print("   " + edit(bvc, "    multi_contents_view_->GetInactiveContentsView()->SetWebContents(nullptr);\n"
                            "    active_contents_view->SetWebContents(nullptr);\n",
                       "    // Loafer (LOAF-344): the page on screen, kept to fade out.\n"
                       "    if (LoaferTabFade* fade = LoaferTabFade::FindIn(this)) {\n"
                       "      fade->Capture(old_contents, new_contents);\n"
                       "    }\n"
                       "    multi_contents_view_->GetInactiveContentsView()->SetWebContents(nullptr);\n"
                       "    active_contents_view->SetWebContents(nullptr);\n",
                       "browser_view.cc tab fade capture"))
    print("   " + edit(bvc, "void BrowserView::UpdateToolbar(content::WebContents* contents) {\n"
                            "  // We may end up here during destruction.\n"
                            "  if (toolbar_) {\n"
                            "    toolbar_->Update(contents);\n"
                            "  }\n",
                       "void BrowserView::UpdateToolbar(content::WebContents* contents) {\n"
                       "  // We may end up here during destruction.\n"
                       "  if (toolbar_) {\n"
                       "    toolbar_->Update(contents);\n"
                       "  }\n"
                       "  // Loafer (LOAF-268): a popup's address is its bar's.\n"
                       "  if (LoaferPopupBar* bar = LoaferPopupBar::FindIn(this)) {\n"
                       "    bar->Update();\n"
                       "  }\n",
                       "browser_view.cc popup bar address"))
    print("   " + edit(bvc, "bool BrowserView::UpdateToolbarSecurityState() {\n"
                            "  // We may end up here during destruction.\n",
                       "bool BrowserView::UpdateToolbarSecurityState() {\n"
                       "  // Loafer (LOAF-268): and its security mark.\n"
                       "  if (LoaferPopupBar* bar = LoaferPopupBar::FindIn(this)) {\n"
                       "    bar->Update();\n"
                       "  }\n"
                       "  // We may end up here during destruction.\n",
                       "browser_view.cc popup bar security"))

    ppl = root + "/chrome/browser/ui/views/frame/layout/browser_view_popup_layout_impl.cc"
    print("   " + edit(ppl, '#include "chrome/browser/ui/views/frame/multi_contents_view.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_popup_bar.h"\n'
                       '#include "chrome/browser/ui/views/frame/multi_contents_view.h"\n'
                       '#include "ui/compositor/layer.h"\n',
                       "popup layout include"))
    print("   " + edit(ppl, "  constexpr gfx::Size kMinContentsSize(1, 1);\n",
                       "  constexpr gfx::Size kMinContentsSize(1, 1);\n"
                       "  // Loafer (LOAF-268): the bar and the margin round the card.\n"
                       "  int loafer_height = 0;\n"
                       "  if (LoaferPopupBar* bar = LoaferPopupBar::FindIn(views().browser_view);\n"
                       "      bar && bar->ShowsCard()) {\n"
                       "    loafer_height = bar->GetBarHeight() + LoaferPopupBar::Margin();\n"
                       "  }\n",
                       "popup layout minimum size"))
    print("   " + edit(ppl, "                       toolbar_size.height() + separator_height);\n",
                       "                       toolbar_size.height() + separator_height +\n"
                       "                       loafer_height);\n",
                       "popup layout minimum height"))
    print("   " + edit(ppl, "  // Lay out infobar container if present.\n"
                            "  if (IsParentedTo(views().infobar_container, views().browser_view)) {\n",
                       "  // Loafer (LOAF-268): a website's popup in Loafer's look -- its bar on\n"
                       "  // top, the page below it a rounded card in the margin, as a tab's page\n"
                       "  // is in the main window. In fullscreen the page has the whole window.\n"
                       "  LoaferPopupBar* loafer_bar = LoaferPopupBar::FindIn(views().browser_view);\n"
                       "  const bool loafer_card = loafer_bar && loafer_bar->ShowsCard();\n"
                       "  if (loafer_bar) {\n"
                       "    gfx::Rect bar_bounds;\n"
                       "    if (loafer_card) {\n"
                       "      bar_bounds = gfx::Rect(params.visual_client_area.x(),\n"
                       "                             params.visual_client_area.y(),\n"
                       "                             params.visual_client_area.width(),\n"
                       "                             loafer_bar->GetBarHeight());\n"
                       "      params.SetTop(bar_bounds.bottom());\n"
                       "      const int m = LoaferPopupBar::Margin();\n"
                       "      params.visual_client_area.Inset(gfx::Insets::TLBR(0, m, m, m));\n"
                       "    }\n"
                       "    layout.AddChild(loafer_bar, bar_bounds, loafer_card);\n"
                       "  }\n"
                       "\n"
                       "  // Lay out infobar container if present.\n"
                       "  if (IsParentedTo(views().infobar_container, views().browser_view)) {\n",
                       "popup layout bar"))
    print("   " + edit(ppl, "  layout.AddChild(views().multi_contents_view, contents_bounds);\n",
                       "  layout.AddChild(views().multi_contents_view, contents_bounds);\n"
                       "\n"
                       "  // ...with the main window's rounded corners: one card with an infobar\n"
                       "  // on top, whose top corners round and the page's square while it shows\n"
                       "  // (as the tabbed layout does, LOAF-62). Decided on every pass, so a\n"
                       "  // fullscreen video gets square ones.\n"
                       "  if (loafer_bar) {\n"
                       "    const int radius =\n"
                       "        loafer_card ? loafer::shell::ContentCornerRadius() : 0;\n"
                       "    const bool infobar = delegate().IsInfobarVisible();\n"
                       "    const float page_top = infobar ? 0 : radius;\n"
                       "    views().multi_contents_view->SetBackgroundRadii(\n"
                       "        radius > 0 ? gfx::RoundedCornersF(page_top, page_top, radius, radius)\n"
                       "                   : gfx::RoundedCornersF());\n"
                       "    views::View* bar_infobar = views().infobar_container;\n"
                       "    if (bar_infobar && !bar_infobar->layer()) {\n"
                       "      bar_infobar->SetPaintToLayer();\n"
                       "      bar_infobar->layer()->SetFillsBoundsOpaquely(false);\n"
                       "    }\n"
                       "    if (bar_infobar) {\n"
                       "      bar_infobar->layer()->SetRoundedCornerRadius(\n"
                       "          radius > 0 ? gfx::RoundedCornersF(radius, radius, 0, 0)\n"
                       "                     : gfx::RoundedCornersF());\n"
                       "    }\n"
                       "  }\n",
                       "popup layout card"))

    # ...in the colours of the space it was opened from: Chromium knows the
    # opener (|source_contents|, noopener popups included) and the new window
    # only here, once Navigate() has made it.
    bts = root + "/chrome/browser/ui/browser_tabstrip.cc"
    print("   " + edit(bts, '#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"\n',
                       '#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n',
                       "browser_tabstrip include"))
    print("   " + edit(bts, "  ConfigureTabGroupForNavigation(&params);\n"
                            "\n"
                            "  Navigate(&params);\n"
                            "  return params.navigated_or_inserted_contents;\n",
                       "  ConfigureTabGroupForNavigation(&params);\n"
                       "\n"
                       "  Navigate(&params);\n"
                       "  // Loafer (LOAF-268): a popup wears its opener's space.\n"
                       "  if (disposition == ui::mojom::WindowOpenDisposition::kNewPopup &&\n"
                       "      params.browser && source_contents) {\n"
                       "    if (auto* spaces = loafer::SpacesServiceFactory::GetForProfile(\n"
                       "            params.browser->GetProfile())) {\n"
                       "      spaces->NotePopupOpened(source_contents, params.browser);\n"
                       "    }\n"
                       "  }\n"
                       "  return params.navigated_or_inserted_contents;\n",
                       "browser_tabstrip popup space"))

    # 14c. Spell-check dictionaries (LOAF-270), as Arch's Firefox gets them:
    #      American English shipped beside the browser, every other language
    #      from the system's Hunspell files, converted with Chromium's own
    #      converter (spellchecker/loafer_system_dictionaries.*) just before
    #      Chromium opens the .bdic. Chromium downloaded them from Google;
    #      ungoogled blocks that, which left spell check with nothing.
    shd = root + "/chrome/browser/spellchecker/spellcheck_hunspell_dictionary.cc"
    print("   " + edit(shd, '#include "chrome/browser/spellchecker/spellcheck_service.h"\n',
                       '#if BUILDFLAG(IS_LINUX)\n'
                       '#include "chrome/browser/spellchecker/loafer_system_dictionaries.h"\n'
                       '#endif\n'
                       '#include "chrome/browser/spellchecker/spellcheck_service.h"\n',
                       "spellcheck dictionary include"))
    print("   " + edit(shd, "  base::FilePath dict_path =\n"
                            "      spellcheck::GetVersionedFileName(language, dict_dir);\n"
                            "\n"
                            "  return OpenDictionaryFile(task_runner, dict_path);\n",
                       "  base::FilePath dict_path =\n"
                       "      spellcheck::GetVersionedFileName(language, dict_dir);\n"
                       "\n"
                       "#if BUILDFLAG(IS_LINUX)\n"
                       "  // Loafer (LOAF-270): from the system's Hunspell files, or shipped.\n"
                       "  // Linux alone (LOAF-477): Windows and macOS check spelling with\n"
                       "  // their own, Hunspell only for what those don't have.\n"
                       "  loafer::EnsureSpellcheckDictionary(dict_path);\n"
                       "#endif\n"
                       "  return OpenDictionaryFile(task_runner, dict_path);\n",
                       "spellcheck dictionary from the system"))
    scb = root + "/chrome/browser/spellchecker/BUILD.gn"
    print("   " + edit(scb, '    "spellcheck_hunspell_dictionary.cc",\n'
                            '    "spellcheck_service.cc",\n'
                            '  ]\n',
                       '    "spellcheck_hunspell_dictionary.cc",\n'
                       '    "spellcheck_service.cc",\n'
                       '  ]\n'
                       '\n'
                       '  # Loafer (LOAF-270): dictionaries from the system, or shipped.\n'
                       '  # Linux alone (LOAF-477): the others have their own spell checker.\n'
                       '  if (is_linux) {\n'
                       '    sources += [\n'
                       '      "loafer_system_dictionaries.cc",\n'
                       '      "loafer_system_dictionaries.h",\n'
                       '    ]\n'
                       '    data_deps = [ ":loafer_shipped_dictionaries" ]\n'
                       '  }\n',
                       "spellchecker BUILD sources"))
    print("   " + edit(scb, '  if (!is_android) {\n'
                            '    deps += [ "//third_party/hunspell" ]\n'
                            '  }\n',
                       '  if (!is_android) {\n'
                       '    deps += [ "//third_party/hunspell" ]\n'
                       '  }\n'
                       '  if (is_linux) {\n'
                       '    deps += [ "//chrome/tools/convert_dict:lib" ]\n'
                       '  }\n',
                       "spellchecker BUILD converter dep"))
    print("   " + edit(scb, 'source_set("unit_tests") {\n',
                       '# Loafer (LOAF-270): American English, shipped beside the browser in\n'
                       '# dictionaries/, as Arch\'s Firefox ships it.\n'
                       'copy("loafer_shipped_dictionaries") {\n'
                       '  sources = [ "//third_party/hunspell_dictionaries/en-US-10-2.bdic" ]\n'
                       '  outputs = [ "$root_out_dir/dictionaries/{{source_file_part}}" ]\n'
                       '}\n'
                       '\n'
                       'source_set("unit_tests") {\n',
                       "spellchecker BUILD shipped dictionary"))
    cdb = root + "/chrome/tools/convert_dict/BUILD.gn"
    print("   " + edit(cdb, 'source_set("lib") {\n'
                            '  # Production code shouldn\'t be depending on this.\n'
                            '  testonly = true\n',
                       'source_set("lib") {\n'
                       '  # Loafer (LOAF-270): the browser converts the system\'s Hunspell\n'
                       '  # dictionaries with it (spellchecker/loafer_system_dictionaries.cc).\n',
                       "convert_dict lib for the browser"))

    # 15. After a crash (LOAF-89). Two things made any crash a crash loop: the
    #     next launch offers "Restore pages?", anchored to the app menu button,
    #     and with the toolbar hidden that button is in no window -- its
    #     fallback anchor is looked up through the button's own widget, finds
    #     nothing, and CHECKs, before the launch can ever exit cleanly.
    # 15a. Every popup anchored to the app menu (about 14: relaunch to update,
    #      low storage, global errors, ...): the browser's app menu button
    #      never hands an undrawn button to AppMenuButton's fallback, which
    #      CHECKs twice: for the browser found through the button, and for the
    #      fallback anchor in it -- only there once the window is shown, and
    #      "Restore pages?" asks before that. It uses that anchor when it is
    #      there (found through the browser if need be), else the window's top
    #      strip, so it hangs from the window's top right.
    bamb_h = root + "/chrome/browser/ui/views/toolbar/browser_app_menu_button.h"
    print("   " + edit(bamb_h,
                       "  // AppMenuButton:\n"
                       "  void SetTypeAndSeverity(\n",
                       "  // AppMenuButton:\n"
                       "  views::BubbleAnchor GetAnchor() override;\n"
                       "  void SetTypeAndSeverity(\n",
                       "app menu button GetAnchor declaration"))
    bamb = root + "/chrome/browser/ui/views/toolbar/browser_app_menu_button.cc"
    print("   " + edit(bamb,
                       '#include "chrome/browser/ui/views/toolbar/toolbar_view.h"\n',
                       '#include "chrome/browser/ui/views/toolbar/toolbar_view.h"\n'
                       '#include "chrome/browser/ui/browser_element_identifiers.h"\n'
                       '#include "chrome/browser/ui/views/frame/browser_view.h"\n'
                       '#include "chrome/browser/ui/views/frame/top_container_view.h"\n'
                       '#include "chrome/browser/ui/views/interaction/browser_elements_views.h"\n',
                       "app menu button includes"))
    print("   " + edit(bamb,
                       "BrowserAppMenuButton::~BrowserAppMenuButton() = default;\n",
                       "BrowserAppMenuButton::~BrowserAppMenuButton() = default;\n"
                       "\n"
                       "views::BubbleAnchor BrowserAppMenuButton::GetAnchor() {\n"
                       "  // Loafer (LOAF-89): with the toolbar hidden this button is never drawn,\n"
                       "  // and AppMenuButton's fallback CHECKs its way out when it cannot find\n"
                       "  // the browser through the button, or the fallback anchor in it -- which\n"
                       "  // is only there once the window is shown, and \"Restore pages?\" after a\n"
                       "  // crash asks before that. Never hand an undrawn button to it: use the\n"
                       "  // fallback anchor when it is there, else the window's top strip -- empty\n"
                       "  // with the toolbar hidden, so the popup hangs from the window's top\n"
                       "  // right as it would from this button. (Anchored to the page area, it\n"
                       "  // hung below the page, off the window.)\n"
                       "  if (!IsDrawn() && toolbar_view_ && toolbar_view_->browser()) {\n"
                       "    BrowserElementsViews* elements = BrowserElementsViews::From(this);\n"
                       "    if (!elements) {\n"
                       "      elements = BrowserElementsViews::From(toolbar_view_->browser());\n"
                       "    }\n"
                       "    if (auto* element = elements ? elements->GetElement(\n"
                       "                                       kFallbackPopupAnchorElementId)\n"
                       "                                 : nullptr) {\n"
                       "      return views::BubbleAnchor(element);\n"
                       "    }\n"
                       "    if (auto* browser_view = BrowserView::GetBrowserViewForBrowser(\n"
                       "            toolbar_view_->browser())) {\n"
                       "      return views::BubbleAnchor(browser_view->top_container());\n"
                       "    }\n"
                       "  }\n"
                       "  return AppMenuButton::GetAnchor();\n"
                       "}\n",
                       "app menu button GetAnchor"))

    # 15b. After a crash, reopen the last session as an ordinary launch would
    #      (2026-09-24) -- unless the last automatic reopen itself crashed
    #      within a minute, when Chrome's way (no restore, and ask) stands so a
    #      tab that crashes the browser cannot crash every launch. Asked last,
    #      so only about a launch after a crash.
    sbcc = root + "/chrome/browser/ui/startup/startup_browser_creator.cc"
    print("   " + edit(sbcc,
                       '#include "chrome/browser/ui/startup/startup_browser_creator_impl.h"\n',
                       '#include "chrome/browser/ui/startup/startup_browser_creator_impl.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       "startup_browser_creator include"))
    print("   " + edit(sbcc,
                       "         !base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
                       "             switches::kHideCrashRestoreBubble);\n"
                       "}\n",
                       "         !base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
                       "             switches::kHideCrashRestoreBubble) &&\n"
                       "         // Loafer (LOAF-89): reopen instead, with a safety net.\n"
                       "         !loafer::shell::ReopenAfterCrash();\n"
                       "}\n",
                       "post-crash launch"))
    # 15c. The installer's "Restart Loafer" (LOAF-512): an update that waited
    #      for a running Loafer is taken on its restart. The installer starts
    #      loafer.exe with this switch; the running Loafer gets the command
    #      line and restarts as its own menu's restart would. A Loafer that
    #      isn't running just opens.
    print("   " + edit(sbcc,
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/lifetime/application_lifetime.h"\n',
                       "restart-for-update include"))
    print("   " + edit(sbcc,
                       "    const StartupProfilePathInfo& profile_path_info) {\n"
                       "  if (profile_path_info.mode == StartupProfileMode::kError) {\n"
                       "    return;\n"
                       "  }\n\n"
                       "  Profile* profile = nullptr;\n",
                       "    const StartupProfilePathInfo& profile_path_info) {\n"
                       "#if BUILDFLAG(IS_WIN)\n"
                       "  // Loafer (LOAF-512): the installer's \"Restart Loafer\", for an update\n"
                       "  // that waited for this Loafer to close.\n"
                       "  if (command_line.HasSwitch(\"loafer-restart-for-update\")) {\n"
                       "    chrome::AttemptRestart();\n"
                       "    return;\n"
                       "  }\n"
                       "#endif\n"
                       "  if (profile_path_info.mode == StartupProfileMode::kError) {\n"
                       "    return;\n"
                       "  }\n\n"
                       "  Profile* profile = nullptr;\n",
                       "restart for update"))

    # 16. Extension popups without the native toolbar (LOAF-87). Chromium
    #     hangs an extension's popup from its toolbar button, which Loafer
    #     hides; the extensions bridge places an unpainted anchor over what
    #     was clicked in the sidebar or the site-controls panel (or the search
    #     bar, for openPopup() and shortcuts). Never a view that isn't drawn:
    #     that is what crashed "Restore pages?" (LOAF-89).
    etd = root + "/chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc"
    print("   " + edit(etd,
                       '#include "ui/views/view_tracker.h"\n',
                       '#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"\n'
                       '#include "ui/views/view_tracker.h"\n',
                       "extensions toolbar include"))
    print("   " + edit(etd,
                       "    const extensions::ExtensionId& action_id) {\n"
                       "  ToolbarActionView* view = GetViewForId(action_id);\n"
                       "  return view ? view->GetReferenceButtonForPopup()\n"
                       "              : GetExtensionsButtonAnchor();\n",
                       "    const extensions::ExtensionId& action_id) {\n"
                       "  // Loafer (LOAF-87): with the toolbar hidden, where it was clicked.\n"
                       "  if (views::View* anchor = LoaferExtensionsBridge::AnchorFor(browser_)) {\n"
                       "    return views::BubbleAnchor(anchor);\n"
                       "  }\n"
                       "  ToolbarActionView* view = GetViewForId(action_id);\n"
                       "  return view ? view->GetReferenceButtonForPopup()\n"
                       "              : GetExtensionsButtonAnchor();\n",
                       "extension popup anchor"))
    ead = root + "/chrome/browser/ui/views/extensions/extension_action_delegate_desktop.cc"
    # M155 dropped browser_view.h here and asks the container for the arrow.
    print("   " + edit(ead,
                       '#include "chrome/browser/ui/views/extensions/extensions_container_views.h"\n',
                       '#include "chrome/browser/ui/views/extensions/extensions_container_views.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"\n',
                       "extension popup include"))
    arrow = ("  views::BubbleBorder::Arrow arrow =\n"
             "      extensions_container_views_ ? extensions_container_views_->GetPopupArrow()\n"
             "                                  : views::BubbleBorder::TOP_RIGHT;\n")
    print("   " + edit(ead,
                       arrow,
                       arrow +
                       "  // Loafer (LOAF-87): from the sidebar on the window's left, the popup\n"
                       "  // drops down and to the right, over the page, not off the window.\n"
                       "  if (LoaferExtensionsBridge::AnchorFor(browser_)) {\n"
                       "    arrow = views::BubbleBorder::TOP_LEFT;\n"
                       "  }\n",
                       "extension popup arrow"))
    # chrome.action.openPopup() refused outright with the toolbar hidden
    # ("Browser window has no toolbar."): with the bridge's anchor there is
    # somewhere to open it.
    eaa = root + "/chrome/browser/extensions/api/extension_action/extension_action_api.cc"
    print("   " + edit(eaa,
                       '#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"\n',
                       '#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"\n',
                       "openPopup include"))
    print("   " + edit(eaa,
                       "  if (!WindowFeatureController::From(&browser)->SupportsWindowFeature(\n"
                       "          WindowFeatureController::WindowFeature::kFeatureToolbar) ||\n"
                       "      !BrowserWindow::FromBrowser(&browser)->IsToolbarVisible()) {\n",
                       "  // Loafer (LOAF-87): the toolbar is hidden, and the popup opens below\n"
                       "  // the sidebar's search bar instead.\n"
                       "  if (!LoaferExtensionsBridge::AnchorFor(&browser) &&\n"
                       "      (!WindowFeatureController::From(&browser)->SupportsWindowFeature(\n"
                       "           WindowFeatureController::WindowFeature::kFeatureToolbar) ||\n"
                       "       !BrowserWindow::FromBrowser(&browser)->IsToolbarVisible())) {\n",
                       "openPopup without the toolbar"))

    # 19. Infobars inside the frame (LOAF-62). The tabbed layout places the
    #     infobar container from the whole client area -- flush at the top,
    #     full width -- before the page, whose rect alone gets the margin
    #     (12f). So an infobar sat outside the floating page, square, over
    #     the draggable top margin. Framed, it now takes the page's left,
    #     right and top insets and becomes the top of the page's card: its
    #     top corners rounded, the page's square while it shows, and the
    #     page starting right at its bottom.
    tl = root + "/chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.cc"
    print("   " + edit(tl, '#include "chrome/browser/ui/views/infobars/infobar_container_view.h"\n',
                       '#include "chrome/browser/ui/views/infobars/infobar_container_view.h"\n'
                       '#include "ui/compositor/layer.h"\n',
                       "tabbed layout layer include"))
    print("   " + edit(tl, "      infobar_bounds =\n"
                           "          gfx::Rect(params.visual_client_area.x(),\n"
                           "                    params.visual_client_area.y() + additional_offset,\n"
                           "                    params.visual_client_area.width(), infobar_height);\n"
                           "      params.SetTop(params.visual_client_area.y() + infobar_height);\n",
                       "      infobar_bounds =\n"
                       "          gfx::Rect(params.visual_client_area.x(),\n"
                       "                    params.visual_client_area.y() + additional_offset,\n"
                       "                    params.visual_client_area.width(), infobar_height);\n"
                       "      int loafer_infobar_top = 0;\n"
                       "      if (loafer::shell::AlwaysCustomFrame() &&\n"
                       "          !is_fullscreen(layout_data_->window_state)) {\n"
                       "        // Loafer (LOAF-62): the top of the page's card, inset as the\n"
                       "        // page is (12f) -- the page then starts at its bottom.\n"
                       "        const int m = loafer::shell::ContentMargin();\n"
                       "        const int loafer_left =\n"
                       "            layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                    IsParentedTo(views().vertical_tab_strip_region_view,\n"
                       "                                 views().browser_view)\n"
                       "                ? LoaferSidebarSlide::PageMargin(\n"
                       "                      views().vertical_tab_strip_region_view,\n"
                       "                      horizontal_layout.vertical_tab_strip_width, m)\n"
                       "                : m;\n"
                       "        const int overlap =\n"
                       "            layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                    IsParentedTo(views().vertical_tab_strip_region_view,\n"
                       "                                 views().browser_view) &&\n"
                       "                    horizontal_layout.vertical_tab_strip_width > 0\n"
                       "                ? GetVerticalTabStripContentOverlap()\n"
                       "                : 0;\n"
                       "        // Below Windows' caption strip while the sidebar is docked\n"
                       "        // (LOAF-471), as the page is.\n"
                       "        LoaferSidebarPeek* const loafer_strip_peek =\n"
                       "            layout_data_->tab_strip_type == TabStripType::kVertical &&\n"
                       "                    views().vertical_tab_strip_region_view\n"
                       "                ? views().vertical_tab_strip_region_view->loafer_peek()\n"
                       "                : nullptr;\n"
                       "        loafer_infobar_top =\n"
                       "            loafer::shell::ContentTopMargin() +\n"
                       "            (loafer_strip_peek && !loafer_strip_peek->Hidden()\n"
                       "                 ? loafer::shell::CaptionStripExtra()\n"
                       "                 : 0);\n"
                       "        infobar_bounds.Inset(\n"
                       "            gfx::Insets::TLBR(0, loafer_left + overlap, 0, m));\n"
                       "        infobar_bounds.Offset(0, loafer_infobar_top);\n"
                       "      }\n"
                       "      params.SetTop(params.visual_client_area.y() + loafer_infobar_top +\n"
                       "                    infobar_height);\n",
                       "infobar inside the frame"))
    print("   " + edit(tl, "    loafer_contents_rect.Inset(gfx::Insets::TLBR(\n"
                           "        loafer_top, loafer_left + overlap, m, m));\n",
                       "    // Under an infobar the page joins it: the infobar took the top\n"
                       "    // margin (LOAF-62).\n"
                       "    loafer_contents_rect.Inset(gfx::Insets::TLBR(\n"
                       "        infobar_visible ? 0 : loafer_top, loafer_left + overlap, m, m));\n",
                       "page joins the infobar"))
    print("   " + edit(tl, "    views().multi_contents_view->SetBackgroundRadii(\n"
                           "        radius > 0 ? gfx::RoundedCornersF(radius) : gfx::RoundedCornersF());\n",
                       "    // One card with an infobar on top (LOAF-62): its top corners round,\n"
                       "    // the page's square while it shows.\n"
                       "    const float page_top = infobar_visible ? 0 : radius;\n"
                       "    views().multi_contents_view->SetBackgroundRadii(\n"
                       "        radius > 0 ? gfx::RoundedCornersF(page_top, page_top, radius, radius)\n"
                       "                   : gfx::RoundedCornersF());\n"
                       "    // The container has no layer of its own (its infobars and their\n"
                       "    // shadow each have one): give it one, whose rounded corners clip all\n"
                       "    // of them.\n"
                       "    views::View* infobar = views().infobar_container;\n"
                       "    if (!infobar->layer()) {\n"
                       "      infobar->SetPaintToLayer();\n"
                       "      infobar->layer()->SetFillsBoundsOpaquely(false);\n"
                       "    }\n"
                       "    infobar->layer()->SetRoundedCornerRadius(\n"
                       "        radius > 0 ? gfx::RoundedCornersF(radius, radius, 0, 0)\n"
                       "                   : gfx::RoundedCornersF());\n",
                       "page and infobar corners"))

    # 20. Web pages' default scrollbar (LOAF-104): Chromium's overlay
    #     scrollbar -- thin, rounded, no track or arrows, fading when idle --
    #     instead of the classic Fluent bar, on every desktop platform. mode
    #     "overlay", not "device": on Linux, cc and Blink disagree about what
    #     the OS prefers under "device" (see the issue). Pages that style
    #     their own scrollbar keep it. The thumb takes the space's colour from
    #     a Loafer mixer added after all of Chrome's own.
    ntf = root + "/ui/native_theme/features/native_theme_features.cc"
    print("   " + edit(ntf, "#else\n"
                            "constexpr base::FeatureState kOverlayScrollbarFeatureState =\n"
                            "    base::FEATURE_DISABLED_BY_DEFAULT;\n"
                            "#endif\n",
                       "#else\n"
                       "// Loafer (LOAF-104): overlay scrollbars on desktop too.\n"
                       "constexpr base::FeatureState kOverlayScrollbarFeatureState =\n"
                       "    base::FEATURE_ENABLED_BY_DEFAULT;\n"
                       "#endif\n",
                       "overlay scrollbar on by default"))
    print("   " + edit(ntf, "    &kOverlayScrollbar, \"mode\", ScrollbarMode::kDevice, &kScrollbarModeOptions};\n",
                       "    // Loafer (LOAF-104): overlay, not \"device\" -- see the issue.\n"
                       "    &kOverlayScrollbar, \"mode\", ScrollbarMode::kOverlay, &kScrollbarModeOptions};\n",
                       "overlay scrollbar mode"))
    ccm = root + "/chrome/browser/ui/color/chrome_color_mixers.cc"
    print("   " + edit(ccm, '#include "chrome/browser/ui/color/chrome_color_mixers.h"\n',
                       '#include "chrome/browser/ui/color/chrome_color_mixers.h"\n\n'
                       '#include "chrome/browser/ui/color/loafer_scrollbar_color_mixer.h"\n'
                       '#include "chrome/browser/ui/color/loafer_space_color_mixer.h"\n',
                       "loafer scrollbar mixer include"))
    print("   " + edit(ccm, "  if (key.app_controller) {\n"
                            "    key.app_controller->AddColorMixers(provider, key);\n"
                            "  }\n"
                            "}\n",
                       "  if (key.app_controller) {\n"
                       "    key.app_controller->AddColorMixers(provider, key);\n"
                       "  }\n"
                       "\n"
                       "  // Loafer (LOAF-104, LOAF-14): last of all, after the theme's own\n"
                       "  // mixers.\n"
                       "  AddLoaferScrollbarColorMixer(provider, key);\n"
                       "  AddLoaferSpaceColorMixer(provider, key);\n"
                       "}\n",
                       "loafer scrollbar mixer"))
    cbuild = root + "/chrome/browser/ui/color/BUILD.gn"
    print("   " + edit(cbuild, '    "chrome_color_mixers.cc",\n',
                       '    "chrome_color_mixers.cc",\n'
                       '    "loafer_scrollbar_color_mixer.cc",\n'
                       '    "loafer_scrollbar_color_mixer.h",\n'
                       '    "loafer_space_color_mixer.cc",\n'
                       '    "loafer_space_color_mixer.h",\n',
                       "loafer scrollbar mixer sources"))
    # The themes as data (LOAF-594), which the space mixer draws from.
    print("   " + edit(cbuild, '    "loafer_space_color_mixer.h",\n',
                       '    "loafer_space_color_mixer.h",\n'
                       '    "loafer_themes.cc",\n'
                       '    "loafer_themes.h",\n',
                       "loafer themes sources"))

    # 20b. A site's prompts (LOAF-131): permission prompts and the other
    #      bubbles Chromium hangs off the padlock, or the permission chip,
    #      or the app menu. The toolbar is hidden, so none is drawn, and the
    #      fallback was the browser view's top edge, over the margin. They
    #      open below the sidebar's search bar instead, where the site's
    #      controls are, or on the page's corner with the sidebar hidden
    #      (LoaferExtensionsBridge::PromptAnchorFor). Picture-in-picture and
    #      app windows keep their own anchors.
    bau = root + "/chrome/browser/ui/views/bubble_anchor_util_views.cc"
    print("   " + edit(bau, '#include "chrome/browser/ui/views/frame/browser_view.h"\n',
                       '#include "chrome/browser/ui/views/frame/browser_view.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"\n',
                       "prompt anchor include"))
    print("   " + edit(bau, "  auto* location_bar_view =\n"
                            "      browser_view ? browser_view->GetLocationBarView() : nullptr;\n",
                       "  auto* location_bar_view =\n"
                       "      browser_view ? browser_view->GetLocationBarView() : nullptr;\n"
                       "\n"
                       "  // Loafer (LOAF-131): nothing of the toolbar is drawn to point at;\n"
                       "  // GetPageInfoAnchorRect() says where instead.\n"
                       "  if (loafer::shell::ToolbarHidden() && browser_view &&\n"
                       "      !browser_view->GetIsPictureInPictureType() &&\n"
                       "      !(anchor == Anchor::kCustomTabBar &&\n"
                       "        browser_view->toolbar()->custom_tab_bar())) {\n"
                       "    return {};\n"
                       "  }\n",
                       "prompt anchor config"))
    print("   " + edit(bau, "    if (chip_controller && chip_controller->IsPermissionPromptChipVisible()) {\n",
                       "    // Loafer (LOAF-131): the chip is in the hidden toolbar.\n"
                       "    if (chip_controller && chip_controller->IsPermissionPromptChipVisible() &&\n"
                       "        !loafer::shell::ToolbarHidden()) {\n",
                       "prompt anchor chip"))
    print("   " + edit(bau, "  CHECK(GetPageInfoAnchorConfiguration(browser).anchor.IsNull(),\n"
                       "        base::NotFatalUntil::M162);\n",
                       "  CHECK(GetPageInfoAnchorConfiguration(browser).anchor.IsNull(),\n"
                       "        base::NotFatalUntil::M162);\n"
                       "\n"
                       "  if (loafer::shell::ToolbarHidden()) {\n"
                       "    if (std::optional<gfx::Rect> loafer =\n"
                       "            LoaferExtensionsBridge::PromptAnchorFor(browser)) {\n"
                       "      return *loafer;\n"
                       "    }\n"
                       "  }\n",
                       "prompt anchor rect"))
    # Test-only: headless, Chromium turns every permission request down
    # before a prompt is made, so verify-permission-prompt.mjs couldn't see
    # one. This switch lets the prompt show there.
    prm = root + "/components/permissions/permission_request_manager.cc"
    print("   " + edit(prm, "  if (display::Screen::Get()->IsHeadless()) {\n"
                            "    request->PermissionDenied();\n",
                       "  // Loafer: --loafer-headless-prompts shows it headless too, for\n"
                       "  // verify-permission-prompt.mjs (LOAF-131).\n"
                       "  if (display::Screen::Get()->IsHeadless() &&\n"
                       "      !base::CommandLine::ForCurrentProcess()->HasSwitch(\n"
                       "          \"loafer-headless-prompts\")) {\n"
                       "    request->PermissionDenied();\n",
                       "headless prompts switch"))

    # 20b'. A label in a space-coloured window keeps the colour it's given
    #       (LOAF-166): the sidebar's text, which AddLoaferSpaceColorMixer
    #       hands every popup. Chromium pushes a label's colour until it
    #       reads at 4.5:1, which turned white on a mid blue near-black beside
    #       a white-text sidebar. The maintainer chose the sidebar's look,
    #       knowing the contrast. Windows without a space colour keep Chromium's
    #       rule.
    lbl = root + "/ui/views/controls/label.cc"
    print("   " + edit(lbl, '#include "ui/gfx/color_utils.h"\n',
                       '#include "ui/gfx/color_utils.h"\n'
                       '#include "ui/views/bubble/bubble_dialog_delegate_view.h"\n'
                       '#include "ui/views/widget/widget.h"\n'
                       '#include "ui/views/widget/widget_delegate.h"\n',
                       "label: widget includes"))
    print("   " + edit(lbl, "SkColor Label::GetForegroundColor(SkColor foreground,\n"
                            "                                  SkColor background) const {\n",
                       "SkColor Label::GetForegroundColor(SkColor foreground,\n"
                       "                                  SkColor background) const {\n"
                       "  // Loafer (LOAF-166): the space's text, as the sidebar has it, in a\n"
                       "  // window with a space colour -- the user colour SpacesService sets\n"
                       "  // on it, reached from a dialog through its parent and from a bubble\n"
                       "  // through its anchor.\n"
                       "  for (const Widget* widget = GetWidget(); widget;) {\n"
                       "    if (widget->user_color_override()) {\n"
                       "      return foreground;\n"
                       "    }\n"
                       "    const WidgetDelegate* delegate = widget->widget_delegate();\n"
                       "    const BubbleDialogDelegate* bubble =\n"
                       "        delegate ? const_cast<WidgetDelegate*>(delegate)\n"
                       "                       ->AsBubbleDialogDelegate()\n"
                       "                 : nullptr;\n"
                       "    widget = widget->parent() ? widget->parent()\n"
                       "             : bubble         ? bubble->anchor_widget()\n"
                       "                              : nullptr;\n"
                       "  }\n",
                       "label: the space's text as given"))

    # 20d. The certificate viewer (LOAF-141), opened from the site-controls
    #      panel's "Connection is secure": Chromium's white page with
    #      underlined tabs. Loafer's look instead: the space's colours --
    #      the dialog's window takes them, LOAF-131 -- read from the page's
    #      colours.css, the sidebar's pills for tabs, rounded fields. The
    #      dialog and its title bar stay Chromium's.
    cvh = root + "/chrome/browser/resources/certificate_viewer/certificate_viewer.html"
    print("   " + edit(cvh, '    <link rel="stylesheet" href="certificate_viewer.css">\n',
                       '    <link rel="stylesheet" href="chrome://theme/colors.css?sets=ui">\n'
                       '    <link rel="stylesheet" href="certificate_viewer.css">\n',
                       "certificate viewer colours"))
    cvc = root + "/chrome/browser/resources/certificate_viewer/certificate_viewer.css"
    with open(cvc, encoding="utf-8") as f:
        cv_css = f.read()
    if "LOAF-141" not in cv_css:
        with open(cvc, "a", encoding="utf-8") as f:
            f.write(CERT_VIEWER_CSS)
        print("   %-34s done" % "certificate viewer look")
    else:
        print("   %-34s already applied" % "certificate viewer look")

    # 21. Middle-click autoscroll (LOAF-103), on by default with a setting.
    #     Blink has it all behind the runtime feature MiddleClickAutoscroll,
    #     switched on only on Windows, in WebViewImpl::ApplyWebPreferences. A
    #     WebPreferences field carries the profile pref there instead, and
    #     PrefWatcher re-sends it to open tabs when it changes. Links were
    #     already left out; editable text is too now, where a middle-click
    #     pastes the primary selection on Linux.
    wp = root + "/third_party/blink/public/common/web_preferences/web_preferences.h"
    print("   " + edit(wp, "  bool smooth_scroll_for_find_enabled =\n"
                           "      BUILDFLAG(IS_ANDROID) || BUILDFLAG(IS_IOS);\n",
                       "  bool smooth_scroll_for_find_enabled =\n"
                       "      BUILDFLAG(IS_ANDROID) || BUILDFLAG(IS_IOS);\n"
                       "  // Loafer (LOAF-103): pressing the mouse wheel scrolls the page as the\n"
                       "  // pointer moves. Windows' upstream default; the browser fills in\n"
                       "  // the profile's setting.\n"
                       "  bool middle_click_autoscroll_enabled = BUILDFLAG(IS_WIN);\n",
                       "web prefs: autoscroll field"))
    wpm = root + "/third_party/blink/public/mojom/webpreferences/web_preferences.mojom"
    print("   " + edit(wpm, "  bool smooth_scroll_for_find_enabled;\n",
                       "  bool smooth_scroll_for_find_enabled;\n"
                       "  // Loafer (LOAF-103).\n"
                       "  bool middle_click_autoscroll_enabled;\n",
                       "web prefs mojom: autoscroll"))
    wpt = root + "/third_party/blink/public/common/web_preferences/web_preferences_mojom_traits.h"
    print("   " + edit(wpt, "  static bool smooth_scroll_for_find_enabled(\n"
                            "      const blink::web_pref::WebPreferences& r) {\n"
                            "    return r.smooth_scroll_for_find_enabled;\n"
                            "  }\n",
                       "  static bool smooth_scroll_for_find_enabled(\n"
                       "      const blink::web_pref::WebPreferences& r) {\n"
                       "    return r.smooth_scroll_for_find_enabled;\n"
                       "  }\n"
                       "\n"
                       "  // Loafer (LOAF-103).\n"
                       "  static bool middle_click_autoscroll_enabled(\n"
                       "      const blink::web_pref::WebPreferences& r) {\n"
                       "    return r.middle_click_autoscroll_enabled;\n"
                       "  }\n",
                       "web prefs traits: autoscroll"))
    wpc = root + "/third_party/blink/common/web_preferences/web_preferences_mojom_traits.cc"
    print("   " + edit(wpc, "  out->smooth_scroll_for_find_enabled = data.smooth_scroll_for_find_enabled();\n",
                       "  out->smooth_scroll_for_find_enabled = data.smooth_scroll_for_find_enabled();\n"
                       "  out->middle_click_autoscroll_enabled =\n"
                       "      data.middle_click_autoscroll_enabled();  // Loafer (LOAF-103)\n",
                       "web prefs traits read: autoscroll"))
    wvi = root + "/third_party/blink/renderer/core/exported/web_view_impl.cc"
    # M159 added a Linux branch behind features::kMiddleClickAutoscroll;
    # the profile's setting replaces both.
    wvi_old = ("#if BUILDFLAG(IS_WIN)\n"
               "  RuntimeEnabledFeatures::SetMiddleClickAutoscrollEnabled(true);\n"
               "#elif BUILDFLAG(IS_LINUX)\n"
               "  if (base::FeatureList::IsEnabled(features::kMiddleClickAutoscroll)) {\n"
               "    RuntimeEnabledFeatures::SetMiddleClickAutoscrollEnabled(true);\n"
               "  }\n"
               "#endif\n")
    if wvi_old not in open(wvi, encoding="utf-8").read():
        wvi_old = ("#if BUILDFLAG(IS_WIN)\n"
                   "  RuntimeEnabledFeatures::SetMiddleClickAutoscrollEnabled(true);\n"
                   "#endif\n")
    print("   " + edit(wvi, wvi_old,
                       "  // Loafer (LOAF-103): the profile's setting, on every platform, and\n"
                       "  // able to turn it off again (the Windows line only ever turned on).\n"
                       "  RuntimeEnabledFeatures::SetMiddleClickAutoscrollEnabled(\n"
                       "      prefs.middle_click_autoscroll_enabled);\n",
                       "web view: autoscroll from the pref"))
    node = root + "/third_party/blink/renderer/core/dom/node.cc"
    print("   " + edit(node, '#include "third_party/blink/renderer/core/editing/editing_utilities.h"\n',
                       '#include "third_party/blink/renderer/core/editing/editing_utilities.h"\n'
                       '#include "third_party/blink/renderer/core/html/forms/text_control_element.h"\n',
                       "node: text control include"))
    # M159 added upstream's own, narrower check after this line (editable
    # nodes and enabled, writable text controls, only where middle-click
    # paste is on); Loafer's goes before it and keeps every text control.
    node_loafer = ("      // Loafer (LOAF-103): not in editable text either, where a middle\n"
                   "      // click pastes the primary selection (Linux) -- as Firefox does.\n"
                   "      if (IsEditable(*this) || EnclosingTextControl(this)) {\n"
                   "        return;\n"
                   "      }\n")
    node_m159 = ("      GetDocument().UpdateStyleAndLayout(DocumentUpdateReason::kInput);\n"
                 "\n"
                 "      // Avoid starting middle-click autoscroll on editable elements when\n")
    node_m158 = ("      GetDocument().UpdateStyleAndLayout(DocumentUpdateReason::kInput);\n"
                 "      LayoutObject* layout_object = GetLayoutObject();\n"
                 "      while (layout_object &&\n")
    if node_m159 in open(node, encoding="utf-8").read():
        node_old = node_m159
        node_new = (node_m159.split("\n")[0] + "\n" + node_loafer + "\n" +
                    node_m159.split("\n", 2)[2])
    else:
        node_old = node_m158
        node_new = (node_m158.split("\n")[0] + "\n" + node_loafer +
                    node_m158.split("\n", 1)[1])
    print("   " + edit(node, node_old, node_new,
                       "node: no autoscroll in editable text"))
    ccbc = root + "/chrome/browser/chrome_content_browser_client.cc"
    print("   " + edit(ccbc, '#include "chrome/browser/chrome_content_browser_client_parts.h"\n',
                       '#include "chrome/browser/chrome_content_browser_client_parts.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       "content client: shell prefs include"))
    print("   " + edit(ccbc, "  web_prefs->tabs_to_links = prefs->GetBoolean(prefs::kWebkitTabsToLinks);\n",
                       "  web_prefs->tabs_to_links = prefs->GetBoolean(prefs::kWebkitTabsToLinks);\n"
                       "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
                       "  // Loafer (LOAF-103).\n"
                       "  web_prefs->middle_click_autoscroll_enabled =\n"
                       "      prefs->GetBoolean(loafer::shell::kMiddleClickAutoscrollPref);\n"
                       "#endif\n",
                       "content client: autoscroll pref"))
    # The ad and tracker blocker (LOAF-381): its proxy in front of a page's
    # own requests, beside webRequest's and sign-in's.
    print("   " + edit(ccbc, '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       '#include "chrome/browser/ui/loafer/adblock/adblock_factory.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       "content client: ad blocker include"))
    print("   " + edit(ccbc, "  signin::ProxyingURLLoaderFactory::MaybeProxyRequest(\n"
                             "      frame, type == URLLoaderFactoryType::kNavigation, request_initiator,\n"
                             "      isolation_info, factory_builder);\n",
                       "  signin::ProxyingURLLoaderFactory::MaybeProxyRequest(\n"
                       "      frame, type == URLLoaderFactoryType::kNavigation, request_initiator,\n"
                       "      isolation_info, factory_builder);\n"
                       "\n"
                       "  // Loafer (LOAF-381): ads and trackers, for a page's own requests.\n"
                       "  loafer::adblock::URLLoaderFactory::MaybeProxyRequest(\n"
                       "      frame, type == URLLoaderFactoryType::kNavigation, isolation_info,\n"
                       "      factory_builder);\n",
                       "content client: ad blocker proxy"))
    # The picture-in-picture toggle on a page's videos (LOAF-390): every tab
    # watched, each frame that loads given it. M157 moved desktop's tab
    # helpers out of tab_helpers.cc into TabFeatures: a tab's first contents,
    # and the ones that replace them when it's discarded.
    th = root + "/chrome/browser/ui/tabs/tab_features.cc"
    print("   " + edit(th, '#include "chrome/browser/ui/tab_contents/core_tab_helper.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/pip_toggle.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/reader.h"\n'
                       '#include "chrome/browser/ui/tab_contents/core_tab_helper.h"\n',
                       "tab features: pip toggle include"))
    for contents in ("tab.GetContents()", "new_contents"):
        print("   " + edit(th, "  ChromeTranslateClient::CreateForWebContents(%s);\n" % contents,
                           "  ChromeTranslateClient::CreateForWebContents(%s);\n"
                           "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
                           "  // Loafer (LOAF-390): the picture-in-picture toggle on its videos.\n"
                           "  loafer::WatchPipToggle(%s);\n"
                           "  // The reader view (LOAF-600): is there an article on its page.\n"
                           "  loafer::reader::Watch(%s);\n"
                           "#endif\n" % (contents, contents, contents),
                           "tab features: pip toggle, " + contents))
    # Screenshots' toasts (LOAF-395): saved and copied, with Show opening
    # the downloads sheet; or copied only, in a private window, and what
    # went wrong. Their words come with each (ToastParams' body override).
    tid = root + "/chrome/browser/ui/toasts/api/toast_id.h"
    # The last upstream id moves every milestone (kGlic in M159): anchor on
    # whatever kMaxValue names.
    import re as _re
    _m = _re.search(r"^  kMaxValue = k\w+,\n", open(tid, encoding="utf-8").read(),
                    _re.M)
    print("   " + edit(tid, _m.group(0) if _m else "  kMaxValue = <none>,\n",
                       "  // Loafer's own, far above Chromium's so none of its new ones meets them.\n"
                       "  kLoaferScreenshotSaved = 900,\n"
                       "  kLoaferScreenshotCopied = 901,\n"
                       "  kLoaferMalwareSwitchedOff = 902,\n"
                       "  kLoaferNoArticle = 903,\n"
                       "  kMaxValue = kLoaferNoArticle,\n",
                       "toast ids: Loafer's"))
    tidc = root + "/chrome/browser/ui/toasts/api/toast_id.cc"
    print("   " + edit(tidc, "    case ToastId::kAutofillAiSuggestionRemoved:\n"
                             "      return \"AutofillAiSuggestionRemoved\";\n",
                       "    case ToastId::kAutofillAiSuggestionRemoved:\n"
                       "      return \"AutofillAiSuggestionRemoved\";\n"
                       "    case ToastId::kLoaferScreenshotSaved:\n"
                       "      return \"LoaferScreenshotSaved\";\n"
                       "    case ToastId::kLoaferScreenshotCopied:\n"
                       "      return \"LoaferScreenshotCopied\";\n"
                       "    case ToastId::kLoaferMalwareSwitchedOff:\n"
                       "      return \"LoaferMalwareSwitchedOff\";\n"
                       "    case ToastId::kLoaferNoArticle:\n"
                       "      return \"LoaferNoArticle\";\n",
                       "toast id names: Loafer's"))
    ts = root + "/chrome/browser/ui/toasts/toast_service.cc"
    print("   " + edit(ts, '#include "chrome/browser/ui/commerce/commerce_ui_tab_helper.h"\n',
                       '#include "chrome/browser/ui/commerce/commerce_ui_tab_helper.h"\n'
                       '#include "chrome/browser/ui/loafer/extensions/malware_notice.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/screenshot.h"\n',
                       "toast service: Loafer's includes"))
    print("   " + edit(ts, "  toast_registry_->RegisterToast(\n"
                             "      ToastId::kImageCopied,\n",
                       "  // Loafer (LOAF-395).\n"
                       "  toast_registry_->RegisterToast(\n"
                       "      ToastId::kLoaferScreenshotSaved,\n"
                       "      ToastSpecification::Builder(vector_icons::kContentCopyIcon,\n"
                       "                                  IDS_COPIED_TO_CLIPBOARD_TOAST_BODY)\n"
                       "          // \"View\": Chromium has no plain \"Show\" on the desktop.\n"
                       "          .AddActionButton(\n"
                       "              IDS_PRICE_INSIGHTS_SNACKBAR_BUTTON_TITLE,\n"
                       "              base::BindRepeating(&loafer::ShowScreenshotDownloads))\n"
                       "          .AddCloseButton()\n"
                       "          .Build());\n"
                       "  toast_registry_->RegisterToast(\n"
                       "      ToastId::kLoaferScreenshotCopied,\n"
                       "      ToastSpecification::Builder(vector_icons::kContentCopyIcon,\n"
                       "                                  IDS_COPIED_TO_CLIPBOARD_TOAST_BODY)\n"
                       "          .Build());\n"
                       "\n"
                       "  // Loafer (LOAF-600).\n"
                       "  toast_registry_->RegisterToast(\n"
                       "      ToastId::kLoaferNoArticle,\n"
                       "      ToastSpecification::Builder(vector_icons::kInfoIcon,\n"
                       "                                  IDS_COPIED_TO_CLIPBOARD_TOAST_BODY)\n"
                       "          .Build());\n"
                       "\n"
                       "  // Loafer (LOAF-675). It stays while the page under it loads.\n"
                       "  toast_registry_->RegisterToast(\n"
                       "      ToastId::kLoaferMalwareSwitchedOff,\n"
                       "      ToastSpecification::Builder(features::IsRoundedIconsEnabled()\n"
                       "                                      ? vector_icons::kWarningIcon\n"
                       "                                      : vector_icons::kWarningOldIcon)\n"
                       "          .AddActionButton(\n"
                       "              IDS_PRICE_INSIGHTS_SNACKBAR_BUTTON_TITLE,\n"
                       "              base::BindRepeating(&loafer::OpenMalwareInSettings))\n"
                       "          .AddCloseButton()\n"
                       "          .SetPersistOnNavigation()\n"
                       "          .Build());\n"
                       "\n"
                       "  toast_registry_->RegisterToast(\n"
                       "      ToastId::kImageCopied,\n",
                       "toast service: Loafer's"))
    pw = root + "/chrome/browser/ui/prefs/pref_watcher.cc"
    print("   " + edit(pw, '#include "chrome/common/pref_names.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/common/pref_names.h"\n',
                       "pref watcher: shell prefs include"))
    print("   " + edit(pw, "    prefs::kWebKitWebSecurityEnabled,\n",
                       "    prefs::kWebKitWebSecurityEnabled,\n"
                       "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
                       "    loafer::shell::kMiddleClickAutoscrollPref,  // LOAF-103\n"
                       "#endif\n",
                       "pref watcher: autoscroll"))
    bp = root + "/chrome/browser/prefs/browser_prefs.cc"
    print("   " + edit(bp, '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n',
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-428)\n'
                       '#include "chrome/browser/ui/loafer/sync/sync_service.h"\n'
                       '#endif\n',
                       "browser_prefs: shell prefs include"))
    print("   " + edit(bp, "  loafer::SpacesService::RegisterProfilePrefs(registry);\n",
                       "  loafer::SpacesService::RegisterProfilePrefs(registry);\n"
                       "  loafer::shell::RegisterProfilePrefs(registry);\n"
                       "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-428)\n"
                       "  loafer::sync::SyncService::RegisterProfilePrefs(registry);\n"
                       "#endif\n",
                       "browser_prefs: shell profile prefs"))
    # Settings > Appearance's switches for autoscroll and PiP (LOAF-103,
    # LOAF-116), their strings and their settingsPrivate allowlist entries
    # moved to Loafer's own Settings page (LOAF-191), off Chromium's.

    # 22. The sidebar in F11 (LOAF-98). Fullscreen drops the tab strip
    #     (WindowFeatureController, kFeatureTabStrip), and with it the region
    #     the sidebar lives in -- so even the peek had nothing to slide out.
    #     In browser fullscreen, not a page's (a video), the region stays in
    #     the layout, and the peek treats it as hidden: the hot zone at the
    #     screen's left edge, the sidebar sliding out over the page.
    bvc = root + "/chrome/browser/ui/views/frame/browser_view.cc"
    print("   " + edit(bvc, "  return ShouldDrawTabStrip() && controller &&\n"
                            "         controller->ShouldDisplayVerticalTabs() &&\n"
                            "         browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL;\n",
                       "  // Loafer (LOAF-98): in F11 the sidebar's region stays, for the peek.\n"
                       "  return (ShouldDrawTabStrip() ||\n"
                       "          (loafer::shell::AlwaysCustomFrame() &&\n"
                       "           loafer::shell::InBrowserFullscreen(browser_.get()))) &&\n"
                       "         controller && controller->ShouldDisplayVerticalTabs() &&\n"
                       "         browser_->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL;\n",
                       "vertical strip kept in F11"))
    # ...and in the layout's own copy of the rule, which the layout reads:
    #    without it the region got bounds but the layout drew it invisible.
    bvld = root + "/chrome/browser/ui/views/frame/layout/browser_view_layout_delegate_impl.cc"
    print("   " + edit(bvld, '#include "chrome/browser/ui/find_bar/find_bar.h"\n',
                       '#include "chrome/browser/ui/find_bar/find_bar.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
                       "layout delegate: shell prefs include"))
    #    M155 folded the layout's ShouldDrawVerticalTabStrip() into
    #    GetTabStripType(); F11 keeps a vertical strip only, never a
    #    horizontal one.
    print("   " + edit(bvld, "  // Can there be a tabstrip at all right now?\n"
                             "  if (!browser_view_->ShouldDrawTabStrip()) {\n"
                             "    return TabStripType::kNone;\n"
                             "  }\n",
                       "  // Can there be a tabstrip at all right now?\n"
                       "  // Loafer (LOAF-98): in F11 the sidebar's region stays, for the peek.\n"
                       "  const bool loafer_f11 =\n"
                       "      !browser_view_->ShouldDrawTabStrip() &&\n"
                       "      loafer::shell::AlwaysCustomFrame() &&\n"
                       "      loafer::shell::InBrowserFullscreen(browser_view_->browser());\n"
                       "  if (!browser_view_->ShouldDrawTabStrip() && !loafer_f11) {\n"
                       "    return TabStripType::kNone;\n"
                       "  }\n",
                       "layout delegate: strip kept in F11"))
    print("   " + edit(bvld, "  // Default is horizontal tab strip.\n"
                             "  return TabStripType::kHorizontal;\n",
                       "  // Default is horizontal tab strip.\n"
                       "  if (loafer_f11) {\n"
                       "    return TabStripType::kNone;\n"
                       "  }\n"
                       "  return TabStripType::kHorizontal;\n",
                       "layout delegate: no horizontal strip in F11"))
    # ...and upstream's 1 DIP overlap on fractional scales only against a
    #    strip with width: in F11 the strip stays with none, and the overlap
    #    made the page 1px wider than the screen, starting at -1 (12f's
    #    margin cancels it windowed, and asks the same now).
    print("   " + edit(tl, "      const int inset_amount = horizontal_layout.vertical_tab_strip_width -\n"
                           "                               GetVerticalTabStripContentOverlap();\n",
                       "      const int inset_amount =\n"
                       "          horizontal_layout.vertical_tab_strip_width -\n"
                       "          (horizontal_layout.vertical_tab_strip_width > 0\n"
                       "               ? GetVerticalTabStripContentOverlap()\n"
                       "               : 0);\n",
                       "no overlap against a strip with no width"))

    # 23. Ctrl+Shift+C copies the page's link, as in Arc (LOAF-108; the maintainer's
    #     option A). Inspect element, upstream's Ctrl+Shift+C, moves to
    #     Ctrl+Alt+C, which nothing else uses -- Ctrl+Shift+X on Windows,
    #     where Ctrl+Alt is AltGr (LOAF-478). Inside DevTools its own
    #     Ctrl+Shift+C picker stays. IDC_COPY_URL is already enabled in normal
    #     windows and shows Chromium's "Link copied" toast.
    accel = root + "/chrome/browser/ui/accelerator_table.cc"
    print("   " + edit(accel, "    {ui::VKEY_C, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                              "     IDC_DEV_TOOLS_INSPECT},\n",
                       "    // Loafer (LOAF-108): Ctrl+Shift+C copies the link; inspect moves.\n"
                       "    {ui::VKEY_C, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN, IDC_COPY_URL},\n"
                       "#if BUILDFLAG(IS_WIN)\n"
                       "    // Windows: Ctrl+Alt is AltGr, and AltGr+C types characters (©\n"
                       "    // on US-International), so inspect is Ctrl+Shift+X (LOAF-478).\n"
                       "    {ui::VKEY_X, ui::EF_SHIFT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_DEV_TOOLS_INSPECT},\n"
                       "#else\n"
                       "    {ui::VKEY_C, ui::EF_ALT_DOWN | ui::EF_CONTROL_DOWN,\n"
                       "     IDC_DEV_TOOLS_INSPECT},\n"
                       "#endif\n",
                       "Ctrl+Shift+C copies the link"))
    #     Windows reserves Ctrl+Alt for AltGr, and a Windows debug build
    #     stops at startup on any Ctrl+Alt key (LOAF-478). Loafer's spaces and
    #     tabs keep Ctrl+Alt+arrows there, as Arc for Windows does: no layout
    #     types a character with AltGr and an arrow. Every other one is
    #     still refused.
    print("   " + edit(accel, "    for (auto& mapping : *accelerators) {\n"
                              "      DCHECK((mapping.modifiers & kCtrlAlt) != kCtrlAlt)\n",
                       "    for (auto& mapping : *accelerators) {\n"
                       "      // Loafer (LOAF-478): Ctrl+Alt+arrows type nothing with AltGr.\n"
                       "      if (mapping.keycode == ui::VKEY_LEFT ||\n"
                       "          mapping.keycode == ui::VKEY_RIGHT ||\n"
                       "          mapping.keycode == ui::VKEY_UP ||\n"
                       "          mapping.keycode == ui::VKEY_DOWN) {\n"
                       "        continue;\n"
                       "      }\n"
                       "      DCHECK((mapping.modifiers & kCtrlAlt) != kCtrlAlt)\n",
                       "Ctrl+Alt+arrows allowed on Windows"))
    #     ...as the user sees it: an internal page's address is loafer://,
    #     not the chrome:// it loads as (LOAF-22).
    cmds = root + "/chrome/browser/ui/browser_commands.cc"
    print("   " + edit(cmds, '#include "chrome/browser/ui/toasts/toast_features.h"\n',
                       '#include "chrome/browser/ui/toasts/toast_features.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/copy_link.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "components/url_formatter/product_scheme.h"\n',
                       "browser_commands: product scheme include"))
    #     The empty window has no link: its placeholder's about:blank isn't
    #     one, so nothing is copied and no toast says otherwise.
    print("   " + edit(cmds, "  ui::ScopedClipboardWriter scw(ui::ClipboardBuffer::kCopyPaste);\n"
                             "  scw.WriteText(base::UTF8ToUTF16(web_contents->GetVisibleURL().spec()));\n",
                       "  if (loafer::shell::IsPlaceholderTab(web_contents)) {\n"
                       "    return;  // Loafer: the empty window has no link to copy\n"
                       "  }\n"
                       "  ui::ScopedClipboardWriter scw(ui::ClipboardBuffer::kCopyPaste);\n"
                       "  scw.WriteText(base::UTF8ToUTF16(web_contents->GetVisibleURL().spec()));\n",
                       "copy link: not from the empty window"))
    print("   " + edit(cmds, "  scw.WriteText(base::UTF8ToUTF16(web_contents->GetVisibleURL().spec()));\n",
                       "  // Loafer: loafer://, as the address shows it (LOAF-108), and without\n"
                       "  // what only tracks where it came from (LOAF-601).\n"
                       "  const loafer::shell::LinkToCopy link = loafer::shell::GetLinkToCopy(\n"
                       "      web_contents->GetBrowserContext(),\n"
                       "      url_formatter::BrandInternalUrl(web_contents->GetVisibleURL()));\n"
                       "  scw.WriteText(base::UTF8ToUTF16(link.url.spec()));\n",
                       "copy link: loafer://"))
    print("   " + edit(cmds, "      toast_controller->MaybeShowToast(ToastParams(ToastId::kLinkCopied));\n",
                       "      toast_controller->MaybeShowToast(\n"
                       "          loafer::shell::LinkCopiedToast(link.cleaned));\n",
                       "copy link: its message"))
    #     The same for a link's own "Copy link address", and for the links
    #     Chromium makes to a passage of the page and in its history panel,
    #     which keep the messages they have (LOAF-601). An image's or a
    #     video's address stays as it is.
    copied = '#include "chrome/browser/ui/loafer/shell/copy_link.h"\n'
    rvcm = root + "/chrome/browser/renderer_context_menu/render_view_context_menu.cc"
    print("   " + edit(rvcm, '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"\n',
                       copied + '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"\n',
                       "context menu: copied links include"))
    print("   " + edit(rvcm, "  scw.WriteText(FormatURLForClipboard(url));\n",
                       "  // Loafer (LOAF-601): a link without what only tracks it.\n"
                       "  const loafer::shell::LinkToCopy link =\n"
                       "      id == IDC_CONTENT_CONTEXT_COPYLINKLOCATION\n"
                       "          ? loafer::shell::GetLinkToCopy(browser_context_, url)\n"
                       "          : loafer::shell::LinkToCopy{url};\n"
                       "  scw.WriteText(FormatURLForClipboard(link.url));\n",
                       "context menu: a link without tracking"))
    print("   " + edit(rvcm, "      toast_controller->MaybeShowToast(ToastParams(ToastId::kLinkCopied));\n",
                       "      toast_controller->MaybeShowToast(\n"
                       "          loafer::shell::LinkCopiedToast(link.cleaned));\n",
                       "context menu: its message"))
    passage = root + "/chrome/browser/renderer_context_menu/link_to_text_menu_observer.cc"
    print("   " + edit(passage, '#include "chrome/browser/ui/toasts/api/toast_id.h"\n',
                       copied + '#include "chrome/browser/ui/toasts/api/toast_id.h"\n',
                       "link to a passage: include"))
    print("   " + edit(passage, "  enterprise_data_protection::CopyTextToClipboard(rfh, base::UTF8ToUTF16(text));\n",
                       "  // Loafer (LOAF-601): without what only tracks where it came from.\n"
                       "  const loafer::shell::LinkToCopy link =\n"
                       "      loafer::shell::GetLinkToCopy(rfh->GetBrowserContext(), GURL(text));\n"
                       "  enterprise_data_protection::CopyTextToClipboard(\n"
                       "      rfh, base::UTF8ToUTF16(link.cleaned ? link.url.spec() : text));\n",
                       "link to a passage: without tracking"))
    clusters = root + "/chrome/browser/ui/webui/history_clusters/history_clusters_handler.cc"
    print("   " + edit(clusters, '#include "chrome/browser/profiles/profile.h"\n',
                       '#include "chrome/browser/profiles/profile.h"\n' + copied,
                       "history panel: include"))
    print("   " + edit(clusters, "        scw.WriteText(base::UTF8ToUTF16(url_.spec()));\n",
                       "        // Loafer (LOAF-601): without what only tracks it.\n"
                       "        scw.WriteText(base::UTF8ToUTF16(\n"
                       "            loafer::shell::GetLinkToCopy(\n"
                       "                GetBrowserWindowInterface(interface_)->GetProfile(), url_)\n"
                       "                .url.spec()));\n",
                       "history panel: without tracking"))
    #     A new window (Ctrl+N, a second launch) opens on the empty window,
    #     as startup does (LOAF-65), not on chrome://newtab/ -- which a
    #     normal profile refuses to load ("incorrect profile type", LOAF-58),
    #     leaving the window on a failed page (LOAF-129). A private window
    #     too (LOAF-140): Loafer's empty window in black, not Chromium's
    #     incognito page.
    print("   " + edit(cmds, "  if (browser->GetTabStripModel()->empty()) {\n"
                             "    AddTabAt(browser, GURL(), -1, true);\n"
                             "  }\n",
                       "  if (browser->GetTabStripModel()->empty()) {\n"
                       "    AddTabAt(browser,\n"
                       "             loafer::shell::KeepWindowOnLastTabClose()\n"
                       "                 ? loafer::shell::StartupPlaceholderURL()\n"
                       "                 : GURL(),\n"
                       "             -1, true);\n"
                       "  }\n",
                       "new window: the empty window"))

    # 23b. A normal window closing hands its tabs to another one first: normal
    #      windows share one list of tabs, and closing a window isn't closing
    #      them (2026-09-25, LOAF-129). After the before-close checks,
    #      which may still keep the window, and before the tabs close. The
    #      service decides: nothing while quitting, or with no other window.
    uc = root + "/chrome/browser/ui/unload_controller.cc"
    print("   " + edit(uc, '#include "chrome/browser/profiles/profile.h"\n',
                       '#include "chrome/browser/profiles/profile.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service.h"\n'
                       '#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"\n',
                       "unload_controller include"))
    print("   " + edit(uc, "  if (!HandleBeforeClose()) {\n"
                           "    return;\n"
                           "  }\n",
                       "  if (!HandleBeforeClose()) {\n"
                       "    return;\n"
                       "  }\n"
                       "\n"
                       "  // Loafer: its tabs go on in another window (LOAF-129).\n"
                       "  if (loafer::SpacesService* spaces =\n"
                       "          loafer::SpacesServiceFactory::GetForProfile(\n"
                       "              browser_->GetProfile())) {\n"
                       "    spaces->OnWindowClosing(browser_);\n"
                       "  }\n",
                       "window closing: its tabs to another window"))
    # LOAF-379: ...and first, before any page is asked whether it may leave.
    # Handed over only once nothing could keep the window, they had all been
    # told they were closing: a page asking "Leave site?" asked it for a tab
    # that wasn't closing, and every page had run its unload. So they were
    # unloaded on the way, and loaded again from scratch in the other window.
    # Now they go on there as they were. The call above stays for the forced
    # closes, which skip the asking; it finds nothing left otherwise.
    print("   " + edit(uc, "bool UnloadController::HandleBeforeClose() {\n",
                       "bool UnloadController::HandleBeforeClose() {\n"
                       "  // Loafer (LOAF-379): a shared window's tabs go on in another\n"
                       "  // window, live, before any page is asked whether it may leave.\n"
                       "  if (state_ == State::kIdle && !force_skip_warning_user_on_close()) {\n"
                       "    if (loafer::SpacesService* spaces =\n"
                       "            loafer::SpacesServiceFactory::GetForProfile(\n"
                       "                browser_->GetProfile())) {\n"
                       "      spaces->OnWindowClosing(browser_);\n"
                       "    }\n"
                       "  }\n",
                       "window closing: tabs handed over before asking"))

    # 24. Toasts over a page sit inside it, at its bottom left
    #     (2026-09-24, LOAF-108). Upstream hangs them across the page's top
    #     edge -- the "line of death" under the toolbar -- which in Loafer,
    #     with no toolbar, is the window's edge: "Link copied" came out half
    #     off the screen. Global toasts, anchored to the top container, keep
    #     their place.
    tv = root + "/chrome/browser/ui/toasts/toast_view.cc"
    print("   " + edit(tv, '#include "ui/views/layout/layout_provider.h"\n',
                       '#include "ui/views/layout/layout_provider.h"\n'
                       '#include "ui/views/view_class_properties.h"\n',
                       "toast view: element id include"))
    print("   " + edit(tv, "  const gfx::Size preferred_size =\n"
                           "      GetWidget()->GetContentsView()->GetPreferredSize();\n",
                       "  const gfx::Size preferred_size =\n"
                       "      GetWidget()->GetContentsView()->GetPreferredSize();\n"
                       "  // Loafer: over a page, inside the page's card at its bottom left. The\n"
                       "  // anchor is a strip across the page's top; its parent is the page.\n"
                       "  if (anchor_view->GetProperty(views::kElementIdentifierKey) !=\n"
                       "          kTopContainerElementId &&\n"
                       "      anchor_view->parent()) {\n"
                       "    constexpr int kLoaferInset = 16;\n"
                       "    const int blur = views::BubbleBorder::kShadowBlur;\n"
                       "    const gfx::Rect page = anchor_view->parent()->GetBoundsInScreen();\n"
                       "    const int page_width =\n"
                       "        std::max(page.width() - 2 * kLoaferInset + 2 * blur, 0);\n"
                       "    return gfx::Rect(page.x() + kLoaferInset - blur,\n"
                       "                     page.bottom() - kLoaferInset + blur -\n"
                       "                         preferred_size.height(),\n"
                       "                     std::min(preferred_size.width(), page_width),\n"
                       "                     preferred_size.height());\n"
                       "  }\n",
                       "toast: bottom left of the page"))
    tc = root + "/chrome/browser/ui/toasts/toast_controller.cc"
    print("   " + edit(tc, "    if (global_scope || browser_full_screen) {\n",
                       "    // Loafer: in F11 a page's toast stays on the page, bottom left, as\n"
                       "    // it is windowed; the top container it used is hidden there.\n"
                       "    (void)browser_full_screen;\n"
                       "    if (global_scope) {\n",
                       "toast: F11 on the page too"))

    # 25. ...in its space's colours (2026-09-24, LOAF-108): the ones the
    #     sidebar reports for its window, as the command bar uses (LOAF-88).
    #     Chromium's toast is the theme palette's inverse surface -- a tint of
    #     the space's hue, and on a white space Material's default blue-grey.
    #     Kept per window here, on the toast's side: the sidebar handler's
    #     target already depends on this one, not the other way round.
    tvh = root + "/chrome/browser/ui/toasts/toast_view.h"
    print("   " + edit(tvh, '#include "base/memory/raw_ptr.h"\n',
                       '#include "base/memory/raw_ptr.h"\n'
                       '#include "third_party/skia/include/core/SkColor.h"\n',
                       "toast view header: SkColor include"))
    print("   " + edit(tvh, "  DECLARE_CLASS_ELEMENT_IDENTIFIER_VALUE(kToastViewId);\n",
                       "  DECLARE_CLASS_ELEMENT_IDENTIFIER_VALUE(kToastViewId);\n\n"
                       "  // Loafer (LOAF-108): a toast in a Loafer window wears its space's\n"
                       "  // colours, which the sidebar reports, kept per window (keyed by its\n"
                       "  // BrowserWindowInterface); nullopt forgets the window.\n"
                       "  struct LoaferColors {\n"
                       "    SkColor background;\n"
                       "    SkColor text;\n"
                       "  };\n"
                       "  static void SetLoaferColorsFor(const void* window,\n"
                       "                                 std::optional<LoaferColors> colors);\n"
                       "  static std::optional<LoaferColors> LoaferColorsFor(const void* window);\n"
                       "  void SetLoaferColors(std::optional<LoaferColors> colors);\n",
                       "toast view: Loafer colours API"))
    print("   " + edit(tvh, "  raw_ptr<views::Label> label_ = nullptr;\n",
                       "  raw_ptr<views::Label> label_ = nullptr;\n"
                       "  std::optional<LoaferColors> loafer_colors_;\n",
                       "toast view: Loafer colours member"))
    print("   " + edit(tv, "ToastView::~ToastView() = default;\n",
                       "ToastView::~ToastView() = default;\n\n"
                       "namespace {\n"
                       "std::map<const void*, ToastView::LoaferColors>& LoaferColorsByWindow() {\n"
                       "  static base::NoDestructor<std::map<const void*, ToastView::LoaferColors>>\n"
                       "      colors;\n"
                       "  return *colors;\n"
                       "}\n"
                       "}  // namespace\n\n"
                       "// static\n"
                       "void ToastView::SetLoaferColorsFor(const void* window,\n"
                       "                                   std::optional<LoaferColors> colors) {\n"
                       "  if (colors) {\n"
                       "    LoaferColorsByWindow()[window] = *colors;\n"
                       "  } else {\n"
                       "    LoaferColorsByWindow().erase(window);\n"
                       "  }\n"
                       "}\n\n"
                       "// static\n"
                       "std::optional<ToastView::LoaferColors> ToastView::LoaferColorsFor(\n"
                       "    const void* window) {\n"
                       "  auto it = LoaferColorsByWindow().find(window);\n"
                       "  if (it == LoaferColorsByWindow().end()) {\n"
                       "    return std::nullopt;\n"
                       "  }\n"
                       "  return it->second;\n"
                       "}\n\n"
                       "void ToastView::SetLoaferColors(std::optional<LoaferColors> colors) {\n"
                       "  loafer_colors_ = colors;\n"
                       "  if (loafer_colors_) {\n"
                       "    SetBackgroundColor(loafer_colors_->background);\n"
                       "  }\n"
                       "}\n",
                       "toast view: Loafer colours store"))
    print("   " + edit(tv, "#include <utility>\n",
                       "#include <map>\n#include <utility>\n",
                       "toast view: map include"))
    print("   " + edit(tv, '#include "base/functional/bind.h"\n',
                       '#include "base/functional/bind.h"\n'
                       '#include "base/no_destructor.h"\n',
                       "toast view: NoDestructor include"))
    print("   " + edit(tv, "  GetDialogClientView()->SetBackground(\n"
                           "      views::CreateSolidBackground(ui::kColorToastBackgroundProminent));\n",
                       "  GetDialogClientView()->SetBackground(views::CreateSolidBackground(\n"
                       "      loafer_colors_ ? ui::ColorVariant(loafer_colors_->background)\n"
                       "                     : ui::ColorVariant(ui::kColorToastBackgroundProminent)));\n",
                       "toast: Loafer colour in the entry animation"))
    # M157 removed ToastView::OnThemeChanged, where these were set: the icon
    # and the label take colour ids in Init(), which runs after the
    # controller's SetLoaferColors(), and the background is SetLoaferColors'
    # own.
    print("   " + edit(tv, "      icon_view_->SetImage(ui::ImageModel::FromVectorIcon(\n"
                           "          *icon_, ui::kColorToastForeground, GetIconSize()));\n",
                       "      // Loafer: the space's text colour, when its sidebar has reported it.\n"
                       "      icon_view_->SetImage(ui::ImageModel::FromVectorIcon(\n"
                       "          *icon_,\n"
                       "          loafer_colors_ ? ui::ColorVariant(loafer_colors_->text)\n"
                       "                         : ui::ColorVariant(ui::kColorToastForeground),\n"
                       "          GetIconSize()));\n",
                       "toast: Loafer colour on the icon"))
    print("   " + edit(tv, "  label_->SetEnabledColor(ui::kColorToastForeground);\n",
                       "  if (loafer_colors_) {\n"
                       "    label_->SetEnabledColor(loafer_colors_->text);\n"
                       "  } else {\n"
                       "    label_->SetEnabledColor(ui::kColorToastForeground);\n"
                       "  }\n",
                       "toast: Loafer colour on the label"))
    # Its button as the space's other ones (LOAF-675), not Chromium's dark blue.
    # The x is kColorToastForeground, in loafer_space_color_mixer.cc.
    print("   " + edit(tv, "    action_button_->SetStrokeColorOverride(ui::kColorToastButton);\n",
                       "    action_button_->SetStrokeColorOverride(ui::kColorToastButton);\n"
                       "    if (loafer_colors_) {\n"
                       "      action_button_->SetEnabledTextColors(ui::kColorButtonForeground);\n"
                       "      action_button_->SetBgColorOverride(ui::kColorButtonBackground);\n"
                       "      action_button_->SetStrokeColorOverride(ui::kColorButtonBorder);\n"
                       "    }\n",
                       "toast: Loafer colours on the action button"))
    print("   " + edit(tc, "  if (spec->has_close_button()) {\n"
                           "    toast_view->AddCloseButton(\n",
                       "  // Loafer: the window's space colours (LOAF-108).\n"
                       "  toast_view->SetLoaferColors(\n"
                       "      toasts::ToastView::LoaferColorsFor(browser_window_interface_));\n\n"
                       "  if (spec->has_close_button()) {\n"
                       "    toast_view->AddCloseButton(\n",
                       "toast: Loafer colours from the window"))

    # 26. Dialogs placed against the toolbar (LOAF-93, 2026-09-30):
    #     Chromium puts a window-modal dialog 3 px under the toolbar's
    #     bottom, and a tab-modal one the same way. Loafer has no toolbar, so
    #     the dialog's top landed at the window's top less its frame inset:
    #     off-screen on Wayland, which can't move it back onto the display as
    #     headless does. They start 16 px below the page's top edge instead.
    #     With Chromium's toolbar shown (still bindable), Chromium's place.
    bl = root + "/chrome/browser/ui/views/frame/layout/browser_view_layout_impl.cc"
    print("   " + edit(bl, "  const int kConstrainedWindowOverlap = 3;\n"
                           "  const auto* const browser_view = views().browser_view.get();\n",
                       "  const int kConstrainedWindowOverlap = 3;\n"
                       "  const auto* const browser_view = views().browser_view.get();\n"
                       "  // Loafer (LOAF-93): no toolbar; below the page's top edge.\n"
                       "  if (!views().toolbar || !views().toolbar->GetVisible()) {\n"
                       "    if (const auto contents_rect = layout.GetBoundsFor(\n"
                       "            views().multi_contents_view, browser_view)) {\n"
                       "      return contents_rect->y() + 16;\n"
                       "    }\n"
                       "  }\n",
                       "window-modal dialogs below the page's top"))
    tm = root + "/chrome/browser/ui/views/frame/tab_modal_dialog_host.cc"
    print("   " + edit(tm, "int TabModalDialogHost::GetToolbarOverlappingYCoordinate() {\n",
                       "int TabModalDialogHost::GetToolbarOverlappingYCoordinate() {\n"
                       "  // Loafer (LOAF-93): no toolbar; below the page's top edge.\n"
                       "  if (!browser_view_->toolbar()->GetVisible()) {\n"
                       "    return contents_container_view_\n"
                       "               ->ConvertRectToWidget(\n"
                       "                   contents_container_view_->GetLocalBounds())\n"
                       "               .y() +\n"
                       "           16;\n"
                       "  }\n",
                       "tab-modal dialogs below the page's top"))

    # 27. No shadowed disc on a held-back extension's icon (LOAF-94,
    #     2026-09-30: "a weird circle around the extension"). Chromium paints
    #     it on the toolbar button of an extension whose scripts were held
    #     back; Loafer's panel and search bar draw those icons, and ask in
    #     words instead: a prompt under the search bar and a dot on the
    #     site-controls button.
    ev = root + "/chrome/browser/ui/extensions/extension_action_view_model.cc"
    print("   " + edit(ev, "  image_source->set_paint_blocked_actions_decoration(was_blocked);\n",
                       "  // Loafer (LOAF-94): Loafer asks in words, not with a disc.\n"
                       "  static_cast<void>(was_blocked);\n"
                       "  image_source->set_paint_blocked_actions_decoration(false);\n",
                       "no blocked-actions disc"))

    # 28. Extension dialogs where the prompts are (LOAF-201, 2026-09-30:
    #     the reload dialog "sticks out on the left side of the screen").
    #     Chromium hangs them off the toolbar's extensions button, which
    #     calls itself visible inside Loafer's hidden toolbar, so the bubble
    #     points at nothing drawn. With the toolbar hidden they open below the
    #     sidebar's search bar, or on the page's corner with the sidebar
    #     hidden, as permission prompts do (LoaferExtensionsBridge::
    #     PromptAnchorFor, LOAF-131). Covers every dialog through these
    #     helpers: the reload one, and the rest.
    edu = root + "/chrome/browser/ui/extensions/extension_dialog_utils_views.cc"
    print("   " + edit(edu, '#include "chrome/browser/ui/views/frame/browser_view.h"\n',
                       '#include "chrome/browser/ui/views/frame/browser_view.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/prompt_motion.h"\n'
                       '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_extensions_bridge.h"\n',
                       "extension dialog include"))
    print("   " + edit(edu, "  return container->GetExtensionsButtonAnchor();\n"
                            "}\n",
                       "  return container->GetExtensionsButtonAnchor();\n"
                       "}\n"
                       "\n"
                       "// Loafer (LOAF-201): with the toolbar hidden, where permission prompts\n"
                       "// open -- below the sidebar's search bar, or on the page's corner. False\n"
                       "// (and |dialog_model| left alone) for Chromium's own anchors.\n"
                       "bool ShowLoaferDialog(BrowserView* browser_view,\n"
                       "                      std::unique_ptr<ui::DialogModel>& dialog_model) {\n"
                       "  if (!browser_view || !browser_view->GetWidget() ||\n"
                       "      !loafer::shell::ToolbarHidden()) {\n"
                       "    return false;\n"
                       "  }\n"
                       "  std::optional<gfx::Rect> anchor =\n"
                       "      LoaferExtensionsBridge::PromptAnchorFor(browser_view->browser());\n"
                       "  if (!anchor) {\n"
                       "    return false;\n"
                       "  }\n"
                       "  auto bubble = std::make_unique<views::BubbleDialogModelHost>(\n"
                       "      std::move(dialog_model), static_cast<views::View*>(nullptr),\n"
                       "      views::BubbleBorder::TOP_LEFT);\n"
                       "  bubble->SetAnchorRect(*anchor);\n"
                       "  bubble->set_parent_window(browser_view->GetWidget()->GetNativeView());\n"
                       "  views::Widget* widget = views::BubbleDialogDelegate::CreateBubbleDeprecated(\n"
                       "      std::move(bubble), views::Widget::InitParams::NATIVE_WIDGET_OWNS_WIDGET);\n"
                       "  // Loafer (LOAF-343): grows out of its anchor as a prompt does.\n"
                       "  loafer::motion::AnimatePrompt(widget);\n"
                       "  widget->Show();\n"
                       "  return true;\n"
                       "}\n",
                       "extension dialog helper"))
    print("   " + edit(edu, "                std::unique_ptr<ui::DialogModel> dialog_model) {\n"
                            "  ExtensionsContainerViews* const container =\n",
                       "                std::unique_ptr<ui::DialogModel> dialog_model) {\n"
                       "  if (parent && ShowLoaferDialog(\n"
                       "                    BrowserView::GetBrowserViewForNativeWindow(parent),\n"
                       "                    dialog_model)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  ExtensionsContainerViews* const container =\n",
                       "extension dialog, from a window"))
    print("   " + edit(edu, "  ToolbarButtonProvider* toolbar_button_provider =\n"
                            "      BrowserView::GetBrowserViewForBrowser(browser)->toolbar_button_provider();\n",
                       "  if (ShowLoaferDialog(BrowserView::GetBrowserViewForBrowser(browser),\n"
                       "                       dialog_model)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  ToolbarButtonProvider* toolbar_button_provider =\n"
                       "      BrowserView::GetBrowserViewForBrowser(browser)->toolbar_button_provider();\n",
                       "extension dialog, from a browser"))
    # The page's own overload too: Release2's suite on 157 found the reload
    # dialog opening off the hidden toolbar's extensions button, at x -86,
    # through it (LOAF-432).
    print("   " + edit(edu, "                std::unique_ptr<ui::DialogModel> dialog_model) {\n"
                            "  ExtensionsContainerViews* const container =\n"
                            "      GetExtensionsContainerViews(web_contents);\n",
                       "                std::unique_ptr<ui::DialogModel> dialog_model) {\n"
                       "  if (web_contents &&\n"
                       "      ShowLoaferDialog(BrowserView::GetBrowserViewForNativeWindow(\n"
                       "                           web_contents->GetTopLevelNativeWindow()),\n"
                       "                       dialog_model)) {\n"
                       "    return;\n"
                       "  }\n"
                       "  ExtensionsContainerViews* const container =\n"
                       "      GetExtensionsContainerViews(web_contents);\n",
                       "extension dialog, from a page"))

    # 29. Embedded options in Loafer's Extensions page (LOAF-203,
    #     2026-09-30: his Declutter's options "opened on this page, instead
    #     of in the menu"). An extension whose options_ui doesn't open in a
    #     tab gets them embedded, and Chromium shows those only on
    #     chrome://extensions, in an <extensionoptions> view that page alone
    #     may use. Loafer's Settings page may use it too, and every way to
    #     open such options -- the panel, the search bar, the extension's own
    #     chrome.runtime.openOptionsPage() -- opens the Settings window on
    #     that extension with them showing. A window without the sidebar
    #     keeps Chromium's page.
    print("   " + edit(root + "/chrome/common/extensions/api/_api_features.json",
                       '  "extensionOptionsInternal": {\n'
                       '    "internal": true,\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": ["chrome://extensions/*"]\n',
                       '  "extensionOptionsInternal": {\n'
                       '    "internal": true,\n'
                       '    "channel": "stable",\n'
                       '    "contexts": ["webui"],\n'
                       '    "matches": ["chrome://extensions/*",\n'
                       '                "chrome://loafer-settings.top-chrome/*"]\n',
                       "embedded options for Loafer's Settings"))
    # The view is a guest view: its element needs guestViewInternal too,
    # which chrome://extensions has and Loafer's page hadn't (the renderer
    # aborted: "Feature not available: guestViewInternal").
    print("   " + edit(root + "/extensions/common/api/_api_features.json",
                       '        "chrome://extensions/*",\n'
                       '        "chrome://glic/*",\n',
                       '        "chrome://extensions/*",\n'
                       '        "chrome://loafer-settings.top-chrome/*",\n'
                       '        "chrome://glic/*",\n',
                       "guest views for Loafer's Settings"))
    bewc = root + "/chrome/browser/extensions/browser_extension_window_controller.cc"
    print("   " + edit(bewc, '#include "chrome/browser/ui/singleton_tabs.h"\n'
                             '#endif\n',
                       '#include "chrome/browser/ui/singleton_tabs.h"\n'
                       '#include "chrome/browser/ui/views/frame/browser_view.h"  // nogncheck\n'
                       '#include "chrome/browser/ui/views/frame/loafer_settings_window.h"  // nogncheck\n'
                       '#endif\n',
                       "embedded options include"))
    print("   " + edit(bewc, "  // We need to respect path differences because we don't want opening the\n",
                       "  // Loafer (LOAF-203): embedded options in the Settings window's\n"
                       "  // Extensions, not on chrome://extensions.\n"
                       "  if (!open_in_tab) {\n"
                       "    if (BrowserView* view =\n"
                       "            BrowserView::GetBrowserViewForBrowser(browser_to_use);\n"
                       "        view && view->HasLoaferSidebar()) {\n"
                       "      LoaferSettingsWindow::Show(\n"
                       "          browser_to_use, \"extensions/\" + extension->id() + \"/options\");\n"
                       "      return true;\n"
                       "    }\n"
                       "  }\n"
                       "\n"
                       "  // We need to respect path differences because we don't want opening the\n",
                       "embedded options in the Settings window"))

    # 32. Chromium's menus and dialogs in a gradient space's window take the
    #     gradient's colour where they open (LOAF-216), not its midpoint: a
    #     hook at the end of Widget::GetColorProviderKey lets Loafer adjust a
    #     child widget's key (SpacesService installs it). Views can't call
    #     into chrome/, so it's a plain function pointer, unset elsewhere.
    wh = root + "/ui/views/widget/widget.h"
    print("   " + edit(wh, "}  // namespace views\n\n#endif  // UI_VIEWS_WIDGET_WIDGET_H_",
                       "// Loafer (LOAF-216): adjusts a child widget's colour key -- in a\n"
                       "// gradient space's window, the colour where the widget is. Set by\n"
                       "// chrome/ (SpacesService); null otherwise.\n"
                       "using LoaferColorKeyAdjuster = void (*)(const Widget& widget,\n"
                       "                                        ui::ColorProviderKey& key);\n"
                       "VIEWS_EXPORT void SetLoaferColorKeyAdjuster(\n"
                       "    LoaferColorKeyAdjuster adjuster);\n"
                       "\n"
                       "}  // namespace views\n\n#endif  // UI_VIEWS_WIDGET_WIDGET_H_",
                       "widget.h: Loafer colour key hook"))
    wc = root + "/ui/views/widget/widget.cc"
    hook = ("namespace {\n"
            "// Loafer (LOAF-216): see SetLoaferColorKeyAdjuster().\n"
            "LoaferColorKeyAdjuster g_loafer_color_key_adjuster = nullptr;\n"
            "}  // namespace\n\n"
            "void SetLoaferColorKeyAdjuster(LoaferColorKeyAdjuster adjuster) {\n"
            "  g_loafer_color_key_adjuster = adjuster;\n"
            "}\n\n")
    # M159 made ParentThemeObserver a nested Widget:: class, outside the
    # anonymous namespace.
    wc_m159 = "namespace views {\n\nclass Widget::ParentThemeObserver"
    if wc_m159 in open(wc, encoding="utf-8").read():
        wc_old = wc_m159
        wc_new = "namespace views {\n\n" + hook + "class Widget::ParentThemeObserver"
    else:
        wc_old = "namespace views {\n\nnamespace {\n\nclass ParentThemeObserver"
        wc_new = ("namespace views {\n\n" + hook +
                  "namespace {\n\nclass ParentThemeObserver")
    print("   " + edit(wc, wc_old, wc_new, "widget.cc: Loafer colour key hook"))
    print("   " + edit(wc, "  if (user_color_override_.has_value()) {\n"
                             "    key.user_color = user_color_override_.value();\n"
                             "  }\n"
                             "\n"
                             "  return key;\n",
                       "  if (user_color_override_.has_value()) {\n"
                       "    key.user_color = user_color_override_.value();\n"
                       "  }\n"
                       "\n"
                       "  // Loafer (LOAF-216): a child of a gradient space's window, its colour\n"
                       "  // where it is. Once shown it keeps the one it opened with, until the\n"
                       "  // window's changes (LOAF-595).\n"
                       "  if (g_loafer_color_key_adjuster && parent_ &&\n"
                       "      !user_color_override_.has_value()) {\n"
                       "    if (loafer_placed_color_ &&\n"
                       "        loafer_placed_color_->first == key.user_color) {\n"
                       "      key.user_color = loafer_placed_color_->second;\n"
                       "    } else {\n"
                       "      g_loafer_color_key_adjuster(*this, key);\n"
                       "    }\n"
                       "  }\n"
                       "\n"
                       "  return key;\n",
                       "widget.cc: Loafer colour key adjusted"))
    # One colour for all of it (LOAF-595). A view that keeps its colour -- a
    # dialog's body -- took it as the widget was made, before it had a place,
    # so it had the window's midpoint; one that looks it up as it paints --
    # the frame round it, its title -- had the place's. So: the colour is
    # settled as the widget is shown, its place known, and every view is told
    # if it isn't the one they were made with.
    print("   " + edit(wh, "  std::optional<SkColor> user_color_override_;\n",
                       "  std::optional<SkColor> user_color_override_;\n"
                       "\n"
                       "  // Loafer (LOAF-595): settles the colour of a child of a gradient\n"
                       "  // space's window as it is shown. The pair: the window's colour, and\n"
                       "  // this widget's for it.\n"
                       "  void LoaferPlaceColor();\n"
                       "  std::optional<std::pair<std::optional<SkColor>, std::optional<SkColor>>>\n"
                       "      loafer_placed_color_;\n",
                       "widget.h: Loafer colour kept once shown"))
    print("   " + edit(wc, "void Widget::Show() {\n"
                           "  if (!native_widget_) {\n"
                           "    return;\n"
                           "  }\n",
                       "void Widget::LoaferPlaceColor() {\n"
                       "  loafer_placed_color_.reset();\n"
                       "  if (!g_loafer_color_key_adjuster || !parent_ ||\n"
                       "      user_color_override_.has_value()) {\n"
                       "    return;\n"
                       "  }\n"
                       "  const std::optional<SkColor> window =\n"
                       "      parent_->GetColorProviderKey().user_color;\n"
                       "  const std::optional<SkColor> placed = GetColorProviderKey().user_color;\n"
                       "  if (placed == window) {\n"
                       "    return;\n"
                       "  }\n"
                       "  loafer_placed_color_.emplace(window, placed);\n"
                       "  ThemeChanged();\n"
                       "}\n"
                       "\n"
                       "void Widget::Show() {\n"
                       "  if (!native_widget_) {\n"
                       "    return;\n"
                       "  }\n"
                       "  LoaferPlaceColor();\n",
                       "widget.cc: Loafer colour placed on Show"))
    print("   " + edit(wc, "void Widget::ShowInactive() {\n"
                           "  if (!native_widget_) {\n"
                           "    return;\n"
                           "  }\n",
                       "void Widget::ShowInactive() {\n"
                       "  if (!native_widget_) {\n"
                       "    return;\n"
                       "  }\n"
                       "  LoaferPlaceColor();\n",
                       "widget.cc: Loafer colour placed on ShowInactive"))

    # 31. The camera and microphone preview's device name (LOAF-198): set to
    #     the desktop theme's own text colours, a light grey in a dark theme
    #     on a light space's prompt. The label colours upstream defines as
    #     those same ids instead, which a space's colours reach.
    mvcb = root + "/chrome/browser/ui/views/media_preview/media_view_controller_base.cc"
    print("   " + edit(mvcb, "    device_name_label_->SetEnabledColor(ui::ColorIds::kColorSysOnSurfaceSubtle);\n",
                       "    // Loafer (LOAF-198): upstream's kColorSysOnSurfaceSubtle, by the\n"
                       "    // label id a space's colours reach.\n"
                       "    device_name_label_->SetEnabledColor(\n"
                       "        ui::ColorIds::kColorLabelForegroundSecondary);\n",
                       "media preview: no-device label colour"))
    print("   " + edit(mvcb, "  device_name_label_->SetEnabledColor(ui::ColorIds::kColorSysOnSurface);\n",
                       "  // Loafer (LOAF-198): upstream's kColorSysOnSurface, by the label id.\n"
                       "  device_name_label_->SetEnabledColor(ui::ColorIds::kColorLabelForeground);\n",
                       "media preview: device label colour"))
    # The media controls' titles likewise (reached only by UI DevTools in
    # Loafer, whose toolbar -- and the button that opens them -- is hidden).
    mih = root + "/chrome/browser/ui/views/global_media_controls/media_item_ui_helper.cc"
    print("   " + edit(mih, "  theme.primary_foreground_color_id = ui::kColorSysOnSurface;\n"
                            "  theme.secondary_foreground_color_id = ui::kColorSysOnSurfaceSubtle;\n",
                       "  // Loafer (LOAF-198): upstream's kColorSysOnSurface(Subtle), by the label\n"
                       "  // ids a space's colours reach.\n"
                       "  theme.primary_foreground_color_id = ui::kColorLabelForeground;\n"
                       "  theme.secondary_foreground_color_id = ui::kColorLabelForegroundSecondary;\n",
                       "media controls: title colours"))

    # 33. No hidden omnibox popups in Loafer's windows (LOAF-230). Every
    #     window made the WebUI dropdown and the AI Mode popup at once, each a
    #     loaded chrome://omnibox-popup page in the top-chrome renderer --
    #     about 7 MB of script and 2,350 nodes, 18-27 MB own memory for one
    #     window, ~8 MB more per window -- though Loafer never shows either:
    #     the toolbar is hidden and the command bar has its own
    #     AutocompleteController. Upstream already skips them for web apps,
    #     DevTools and popups and falls back to the native popup, which is
    #     what Chromium's optional toolbar (ToggleToolbar) then shows.
    #     M156 moved the test into CanHostWebUIOmnibox(), which also decides
    #     is_full_webui_omnibox_: false in Loafer's windows too, as no full
    #     WebUI popup is made there.
    lbv = root + "/chrome/browser/ui/views/location_bar/location_bar_view.cc"
    print("   " + edit(lbv, "bool CanHostWebUIOmnibox(BrowserWindowInterface* browser, bool is_popup_mode) {\n"
                            "  if (is_popup_mode) {\n",
                       "bool CanHostWebUIOmnibox(BrowserWindowInterface* browser, bool is_popup_mode) {\n"
                       "  // Loafer (LOAF-230): none in Loafer's windows either; its command bar\n"
                       "  // has its own, and the optional toolbar gets the native popup.\n"
                       "  if (is_popup_mode || base::FeatureList::IsEnabled(kLoaferShell)) {\n",
                       "no hidden omnibox popups"))
    print("   " + edit(lbv, '#include "chrome/browser/ui/views/omnibox/omnibox_popup_view_webui.h"\n',
                       '#include "chrome/browser/ui/views/omnibox/omnibox_popup_view_webui.h"\n'
                       '#include "chrome/browser/ui/webui/loafer_sidebar/loafer_sidebar_ui.h"\n',
                       "location bar: shell feature include"))

    # 34. Hiding the sidebar slides it away while the page grows into its
    #     room, and showing it the reverse (LOAF-342): LoaferSidebarSlide,
    #     started as the hidden setting changes and read by the tabbed
    #     layout -- the page's edge where the sliding sidebar leaves it, and
    #     the region as the docked sidebar, moved left, not the hot zone it
    #     goes to. Nothing under --loafer-no-animations. After 12f, 17 and
    #     22, whose text these anchor on.
    tl = root + "/chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.cc"
    print("   " + edit(tl, "               : 0);\n"
                           "      params.InsetHorizontal(inset_amount, /*leading=*/true);\n",
                       "               : 0);\n"
                       "      // Loafer (LOAF-342): the docked sidebar sliding away or back --\n"
                       "      // the page's edge follows it, the margin between them.\n"
                       "      int loafer_inset_amount = inset_amount;\n"
                       "      if (const std::optional<int> room = LoaferSidebarSlide::PageRoom(\n"
                       "              views().vertical_tab_strip_region_view,\n"
                       "              horizontal_layout.vertical_tab_strip_width)) {\n"
                       "        loafer_inset_amount =\n"
                       "            *room - (horizontal_layout.vertical_tab_strip_width > 0\n"
                       "                         ? GetVerticalTabStripContentOverlap()\n"
                       "                         : 0);\n"
                       "      }\n"
                       "      params.InsetHorizontal(loafer_inset_amount, /*leading=*/true);\n",
                       "sidebar slide: the page's edge"))
    print("   " + edit(tl, "    // A menu open in the sidebar that doesn't fit it reaches over the\n",
                       "    // Loafer (LOAF-342): sliding away or back, the region is the docked\n"
                       "    // sidebar moved left, not the hot zone it goes to.\n"
                       "    if (const std::optional<gfx::Rect> sliding =\n"
                       "            LoaferSidebarSlide::RegionBounds(\n"
                       "                views().vertical_tab_strip_region_view,\n"
                       "                vertical_tab_strip_bounds,\n"
                       "                horizontal_layout.vertical_tab_strip_width)) {\n"
                       "      vertical_tab_strip_bounds = *sliding;\n"
                       "    }\n"
                       "    // A menu open in the sidebar that doesn't fit it reaches over the\n",
                       "sidebar slide: the region"))
    print("   " + edit(tl, '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                           '#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"\n',
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_slide.h"\n'
                       '#include "chrome/browser/ui/views/frame/vertical_tab_strip_region_view.h"\n',
                       "tabbed layout: sidebar slide include"))
    bvc = root + "/chrome/browser/ui/views/frame/browser_view.cc"
    print("   " + edit(bvc, "            vertical_tab_strip_region_view_->loafer_peek()) {\n"
                            "      peek->SidebarHiddenChanged();\n",
                       "            vertical_tab_strip_region_view_->loafer_peek()) {\n"
                       "      // Told first, while the peek can still say it was out (LOAF-342).\n"
                       "      LoaferSidebarSlide::Start(vertical_tab_strip_region_view_,\n"
                       "                                peek->IsPeeking());\n"
                       "      peek->SidebarHiddenChanged();\n",
                       "browser_view: the sidebar slides"))
    print("   " + edit(bvc, '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                            '#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"\n',
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_peek.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_slide.h"\n'
                       '#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"\n',
                       "browser_view: sidebar slide include"))

    # The peek's shadow and the menus (LOAF-359): the shadow is a layer over
    # the sidebar page, so where a menu reaches past the card the shadow lay
    # across it. The open menus' shapes are cut out of the shadow by a mask
    # on its own layer, which ShadowFrameView keeps to itself, so the menus
    # lie on top and the rest of the shadow stays. (A clip on the region
    # took the menu with it; one on the shadow took its whole right side.)
    sfv = root + "/chrome/browser/ui/views/frame/shadow_frame_view"
    print("   " + edit(sfv + ".h",
                       "  void SetShadowCornerRadius(int corner_radius);\n",
                       "  void SetShadowCornerRadius(int corner_radius);\n"
                       "\n"
                       "  // Loafer (LOAF-359): these shapes, in this view's coordinates, with\n"
                       "  // corners of |radius|, cut out of the shadow; none to cut nothing.\n"
                       "  void LoaferMaskShadow(const std::vector<gfx::Rect>& holes, int radius);\n",
                       "shadow_frame_view.h: menus cut out of the shadow"))
    print("   " + edit(sfv + ".h",
                       "  std::unique_ptr<views::ViewDecoration> view_decoration_;\n",
                       "  std::unique_ptr<views::ViewDecoration> view_decoration_;\n"
                       "  // Loafer (LOAF-359): the mask and what paints it.\n"
                       "  std::unique_ptr<LoaferShadowMaskPainter> loafer_mask_painter_;\n"
                       "  std::unique_ptr<ui::LayerTextured> loafer_mask_;\n",
                       "shadow_frame_view.h: the mask"))
    print("   " + edit(sfv + ".h",
                       "#include <optional>\n",
                       "#include <optional>\n#include <vector>\n\n"
                       "#include \"ui/compositor/layer_delegate.h\"\n"
                       "#include \"ui/compositor/layer_textured.h\"\n"
                       "#include \"ui/gfx/geometry/rect.h\"\n"
                       "\n"
                       "class LoaferShadowMaskPainter;\n",
                       "shadow_frame_view.h: includes"))
    print("   " + edit(sfv + ".cc",
                       "void ShadowFrameView::OnThemeChanged() {\n",
                       "void ShadowFrameView::LoaferMaskShadow(const std::vector<gfx::Rect>& holes,\n"
                       "                                       int radius) {\n"
                       "  ui::Layer* shadow =\n"
                       "      view_decoration_ && layer() && view_decoration_->decoration()\n"
                       "          ? view_decoration_->decoration()->layer()\n"
                       "          : nullptr;\n"
                       "  if (!shadow || holes.empty()) {\n"
                       "    if (shadow && shadow->layer_mask_layer()) {\n"
                       "      shadow->SetMaskLayer(nullptr);\n"
                       "    }\n"
                       "    loafer_mask_.reset();\n"
                       "    loafer_mask_painter_.reset();\n"
                       "    return;\n"
                       "  }\n"
                       "  if (!loafer_mask_) {\n"
                       "    loafer_mask_painter_ = std::make_unique<LoaferShadowMaskPainter>();\n"
                       "    loafer_mask_ = std::make_unique<ui::LayerTextured>();\n"
                       "    loafer_mask_->set_delegate(loafer_mask_painter_.get());\n"
                       "    loafer_mask_->SetFillsBoundsOpaquely(false);\n"
                       "    loafer_mask_->SetName(\"LoaferShadowMask\");\n"
                       "  }\n"
                       "  // The shadow's layer is this view's sibling, reaching past it by\n"
                       "  // the blur: the holes in its coordinates.\n"
                       "  const gfx::Vector2d offset =\n"
                       "      layer()->bounds().origin() - shadow->bounds().origin();\n"
                       "  std::vector<gfx::Rect> in_shadow;\n"
                       "  for (gfx::Rect hole : holes) {\n"
                       "    hole.Offset(offset);\n"
                       "    in_shadow.push_back(hole);\n"
                       "  }\n"
                       "  loafer_mask_painter_->Set(std::move(in_shadow), radius);\n"
                       "  loafer_mask_painter_->set_size(shadow->bounds().size());\n"
                       "  loafer_mask_->SetBounds(gfx::Rect(shadow->bounds().size()));\n"
                       "  if (shadow->layer_mask_layer() != loafer_mask_.get()) {\n"
                       "    shadow->SetMaskLayer(loafer_mask_.get());\n"
                       "  }\n"
                       "  loafer_mask_->SchedulePaint(gfx::Rect(shadow->bounds().size()));\n"
                       "}\n"
                       "\n"
                       "void ShadowFrameView::OnThemeChanged() {\n",
                       "shadow_frame_view.cc: menus cut out of the shadow"))
    print("   " + edit(sfv + ".cc",
                       '#include "ui/views/view_decoration.h"\n',
                       '#include "cc/paint/paint_flags.h"\n'
                       '#include "third_party/skia/include/core/SkBlendMode.h"\n'
                       '#include "ui/compositor/paint_recorder.h"\n'
                       '#include "ui/gfx/canvas.h"\n'
                       '#include "ui/gfx/geometry/rect_f.h"\n'
                       '#include "ui/gfx/geometry/vector2d.h"\n'
                       '#include "ui/views/view_decoration.h"\n'
                       "\n"
                       "// Loafer (LOAF-359): opaque but for the holes, clear and rounded.\n"
                       "class LoaferShadowMaskPainter : public ui::LayerDelegate {\n"
                       " public:\n"
                       "  void Set(std::vector<gfx::Rect> holes, int radius) {\n"
                       "    holes_ = std::move(holes);\n"
                       "    radius_ = radius;\n"
                       "  }\n"
                       "  void OnPaintLayer(const ui::PaintContext& context) override {\n"
                       "    ui::PaintRecorder recorder(context, size_);\n"
                       "    gfx::Canvas* canvas = recorder.canvas();\n"
                       "    canvas->DrawColor(SK_ColorBLACK);\n"
                       "    cc::PaintFlags flags;\n"
                       "    flags.setAntiAlias(true);\n"
                       "    flags.setBlendMode(SkBlendMode::kClear);\n"
                       "    for (const gfx::Rect& hole : holes_) {\n"
                       "      canvas->DrawRoundRect(gfx::RectF(hole), radius_, flags);\n"
                       "    }\n"
                       "  }\n"
                       "  void OnDeviceScaleFactorChanged(float old_device_scale_factor,\n"
                       "                                  float new_device_scale_factor) override {}\n"
                       "  void set_size(const gfx::Size& size) { size_ = size; }\n"
                       "\n"
                       " private:\n"
                       "  std::vector<gfx::Rect> holes_;\n"
                       "  int radius_ = 0;\n"
                       "  gfx::Size size_;\n"
                       "};\n"
                       "\n",
                       "shadow_frame_view.cc: includes"))

    # Loafer (LOAF-422): the platform's own enter remembered as the window
    # under the pointer. Wayland's wl_pointer.enter comes as a real
    # kMouseEntered (X11 and Windows send a move instead), dispatched to the
    # window under the pointer -- but only a move told the dispatcher which
    # window that is. A pointer back into the window whose next move was
    # already in another one left the first never sent its exit: views'
    # root view had taken the enter as a move and kept its view hovered,
    # the hidden sidebar's peek held out by the margin beside its card until
    # the pointer crossed that margin again.
    wed = root + "/ui/aura/window_event_dispatcher.cc"
    print("   " + edit(wed,
                       "    case ui::EventType::kMouseMoved:\n"
                       "      // Send an exit to the current |mouse_moved_handler_| and an enter to\n",
                       "    case ui::EventType::kMouseEntered:\n"
                       "      // Loafer (LOAF-422): the platform's own enter -- Wayland's; X11 and\n"
                       "      // Windows send a move -- lands on the window under the pointer.\n"
                       "      // Remember it, as a move does, so the next move elsewhere sends it\n"
                       "      // its exit; send the one before its own. The enter itself goes on\n"
                       "      // to |target| as it is.\n"
                       "      if (target && !(event->flags() & ui::EF_IS_SYNTHESIZED) &&\n"
                       "          target != mouse_moved_handler_) {\n"
                       "        aura::Window* old_mouse_moved_handler = mouse_moved_handler_;\n"
                       "        base::WeakPtr<ui::GestureConsumer> live_window = target->GetWeakPtr();\n"
                       "        DispatchDetails details = DispatchMouseEnterOrExit(\n"
                       "            target, *event, ui::EventType::kMouseExited);\n"
                       "        if (details.dispatcher_destroyed ||\n"
                       "            mouse_moved_handler_ != old_mouse_moved_handler) {\n"
                       "          event->SetHandled();\n"
                       "          details.target_destroyed = !live_window;\n"
                       "          return details;\n"
                       "        }\n"
                       "        if (!live_window) {\n"
                       "          mouse_moved_handler_ = nullptr;\n"
                       "          event->SetHandled();\n"
                       "          details.target_destroyed = true;\n"
                       "          return details;\n"
                       "        }\n"
                       "        mouse_moved_handler_ = target;\n"
                       "      }\n"
                       "      break;\n"
                       "    case ui::EventType::kMouseMoved:\n"
                       "      // Send an exit to the current |mouse_moved_handler_| and an enter to\n",
                       "window_event_dispatcher.cc: the platform's enter"))
    # And its leave (LOAF-422): Wayland's carries no position, so it is
    # aimed at whatever is under the pointer's last point now -- the peek's
    # card, once it has slid in under it -- and aura sent the window it had
    # the pointer over its exit only when the leave was aimed at the root.
    # Views there never heard the pointer go: the hidden sidebar's hot zone
    # stayed hovered and the peek out after a flick past the window's edge.
    print("   " + edit(wed,
                       "        mouse_moved_handler_ = nullptr;\n"
                       "      }\n"
                       "      break;\n"
                       "    case ui::EventType::kMouseEntered:\n",
                       "        mouse_moved_handler_ = nullptr;\n"
                       "      } else if (!(event->flags() & ui::EF_IS_SYNTHESIZED)) {\n"
                       "        // Loafer (LOAF-422): the platform's leave, aimed at the window\n"
                       "        // under the pointer's last point -- which may have moved in under\n"
                       "        // it since. The window the pointer was over gets its exit too.\n"
                       "        if (mouse_moved_handler_ && mouse_moved_handler_ != target) {\n"
                       "          DispatchDetails details = DispatchMouseEnterOrExit(\n"
                       "              target, *event, ui::EventType::kMouseExited);\n"
                       "          if (details.dispatcher_destroyed) {\n"
                       "            event->SetHandled();\n"
                       "            return details;\n"
                       "          }\n"
                       "        }\n"
                       "        mouse_moved_handler_ = nullptr;\n"
                       "      }\n"
                       "      break;\n"
                       "    case ui::EventType::kMouseEntered:\n",
                       "window_event_dispatcher.cc: the platform's leave"))

    # The warning pages say Loafer (LOAF-668). Their texts are shared with
    # Chrome and name Chromium outright, in files gen-identity.py leaves
    # alone; rewriting those would lose or have to carry every translation.
    # The name is replaced in the page's strings as it is made instead, in
    # whatever language they are.
    sip = root + "/components/security_interstitials/content/security_interstitial_page.cc"
    print("   " + edit(sip,
                       '#include "base/i18n/rtl.h"\n',
                       '#include "base/i18n/rtl.h"\n'
                       '#include "base/strings/string_util.h"\n',
                       "security_interstitial_page.cc: string_util"))
    print("   " + edit(sip,
                       '#include "components/security_interstitials/core/metrics_helper.h"\n',
                       '#include "components/security_interstitials/core/metrics_helper.h"\n'
                       '#include "components/version_info/version_info.h"\n',
                       "security_interstitial_page.cc: version_info"))
    print("   " + edit(sip,
                       "  PopulateInterstitialStrings(load_time_data);\n",
                       "  PopulateInterstitialStrings(load_time_data);\n"
                       "  // Loafer (LOAF-668): the shared texts name Chromium.\n"
                       "  for (auto [key, value] : load_time_data) {\n"
                       "    if (std::string* text = value.GetIfString()) {\n"
                       "      base::ReplaceSubstringsAfterOffset(\n"
                       '          text, 0, "Chromium", version_info::GetProductName());\n'
                       "    }\n"
                       "  }\n",
                       "security_interstitial_page.cc: the product's name"))


if __name__ == "__main__":
    main()
