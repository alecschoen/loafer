#!/usr/bin/env bash
# Loafer UI defaults that differ from upstream, as generated patches in
# patches/20-ui. Today: vertical tabs ON out of the box.
#
# Neither file is touched by any other patch layer (verified), so plain
# HEAD-relative diffs are safe here -- no snapshot dance needed.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

# Exact process-name match. pgrep -f matches substrings of ANY argv --
# including this script's own text arriving via a shell wrapper -- which made
# the guard fire with no build running. -x matches the comm name only.
if pgrep -x siso >/dev/null 2>&1 || pgrep -x autoninja >/dev/null 2>&1; then
  echo "error: a build is running; refusing to edit the tree under it." >&2
  exit 1
fi

PREF=chrome/browser/ui/tabs/tab_strip_prefs.cc
git -C "$CHROMIUM_SRC" checkout -- "$PREF"

python3 - "$CHROMIUM_SRC" <<'PY'
import sys
root = sys.argv[1]

def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if old not in src:
        sys.exit("error: anchor for %s not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    print("   %s: done" % what)

# The per-profile pref is the only gate. Until M154 there was a second, the
# kVerticalTabs feature, which this flipped to enabled; upstream launched it
# and removed the feature, so ShouldDisplayVerticalTabs() reads the pref alone.
# (Flipping only the feature used to just add a context-menu item, which is
# exactly the trap a first-time user hit.)
edit(root + "/chrome/browser/ui/tabs/tab_strip_prefs.cc",
     "registry->RegisterBooleanPref(prefs::kVerticalTabsEnabled, false);",
     "// Loafer: on by default. The context-menu toggle still works both ways;\n"
     "  // this is a registered default, so an explicit user choice wins.\n"
     "  registry->RegisterBooleanPref(prefs::kVerticalTabsEnabled, true);",
     "kVerticalTabsEnabled pref")
PY

./scripts/patch-save.sh 20-ui "$PREF"
echo ">> done"
