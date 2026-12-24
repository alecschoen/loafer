#!/usr/bin/env python3
"""After a restart, tabs load only when opened (LOAF-233), when asked to.

  gen-memory.py <chromium work tree>

Session restore hands every restored tab to performance_manager's
BackgroundTabLoadingPolicy, which loads up to 20 of them in the background
(always at least 4), whichever space they're in. With Loafer's setting "After
a restart, load tabs only when you open them" on (the profile pref
loafer.tabs.load_when_opened, off by default; registered by SpacesService),
ShouldLoad() says no to every one: only the tab on screen loads, and Chromium
loads any other the moment it's shown. The pref is read by name, through the
tab's own profile, so this target gets no Loafer include.

An extension's popup loads at full priority (LOAF-575). A popup is kept
invisible until its page has loaded, and a page that can't be seen gets
background priority: on Windows the lowest class, and EcoQoS, so beside a
busy page it opened late or seemed not to open at all. Chromium 159 has the
fix, kPMWithheldFromViewVoter (crbug.com/549552319), off by default: on here.
When upstream turns it on, the anchor goes and so does this edit.

Every edit is anchored; a missing anchor is an error, not a silent skip.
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
        sys.exit("usage: gen-memory.py <chromium_src_root>")
    root = sys.argv[1]
    p = root + "/chrome/browser/performance_manager/policies/background_tab_loading_policy.cc"
    edit(p, '#include "components/favicon/content/content_favicon_driver.h"\n',
         '#include "components/favicon/content/content_favicon_driver.h"\n'
         '#include "components/prefs/pref_service.h"\n'
         '#include "components/user_prefs/user_prefs.h"\n'
         '#include "content/public/browser/web_contents.h"\n',
         "background_tab_loading_policy.cc: includes")
    edit(p, 'bool BackgroundTabLoadingPolicy::ShouldLoad(\n'
            '    const PageNodeToLoadData& page_node_data) {\n',
         'bool BackgroundTabLoadingPolicy::ShouldLoad(\n'
         '    const PageNodeToLoadData& page_node_data) {\n'
         '  // Loafer (LOAF-233): "After a restart, load tabs only when you open\n'
         '  // them" -- the profile\'s loafer.tabs.load_when_opened, read by name.\n'
         '  // No background load at all, not even the minimum: a tab loads when\n'
         '  // it\'s shown, as any unloaded tab does.\n'
         '  if (base::WeakPtr<content::WebContents> contents =\n'
         '          page_node_data.page_node->GetWebContents()) {\n'
         '    PrefService* prefs =\n'
         '        user_prefs::UserPrefs::Get(contents->GetBrowserContext());\n'
         '    if (prefs && prefs->FindPreference("loafer.tabs.load_when_opened") &&\n'
         '        prefs->GetBoolean("loafer.tabs.load_when_opened")) {\n'
         '      return false;\n'
         '    }\n'
         '  }\n',
         "background_tab_loading_policy.cc: load only when opened")

    p = root + "/components/performance_manager/features.cc"
    edit(p, "BASE_FEATURE(kPMWithheldFromViewVoter, base::FEATURE_DISABLED_BY_DEFAULT);\n",
         "// Loafer (LOAF-575): on, so an extension's popup, invisible until it has\n"
         "// loaded, doesn't load at background priority.\n"
         "BASE_FEATURE(kPMWithheldFromViewVoter, base::FEATURE_ENABLED_BY_DEFAULT);\n",
         "features.cc: a popup being loaded isn't a background page")


if __name__ == "__main__":
    main()
