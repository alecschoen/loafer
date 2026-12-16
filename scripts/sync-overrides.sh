#!/usr/bin/env bash
# Copy overrides/ into the Chromium tree, content-preservingly: a file whose
# content already matches keeps its mtime, so the next build recompiles only
# what actually changed. patch-apply.sh does the same copy but requires a
# pristine tree; this is the everyday version for iterating on overrides/
# (the sidebar WebUI, the Mojo handler) on an already-patched tree.
#
# Also removes the tree copies of overrides since deleted (LOAF-267).
#
# Refuses to run while a build is using the tree.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

if pgrep -x siso >/dev/null 2>&1 || pgrep -x autoninja >/dev/null 2>&1; then
  echo "error: a build is running; the tree is its input. Wait for it to finish." >&2
  exit 1
fi

n=0; same=0
while IFS= read -r -d '' f; do
  rel="${f#./}"
  # Notes on the overrides themselves, not files of the browser.
  [[ "${rel##*/}" == "README.md" ]] && continue
  dest="$CHROMIUM_SRC/$rel"
  if cmp -s "overrides/$rel" "$dest" 2>/dev/null; then same=$((same+1)); continue; fi
  mkdir -p "$(dirname "$dest")"
  cp "overrides/$rel" "$dest"
  echo "   updated $rel"; n=$((n+1))
done < <(cd overrides && find . -type f -print0)
echo ">> $n file(s) written, $same unchanged"

# Overrides deleted from overrides/ leave the tree too (LOAF-267).
source ./scripts/lib/prune-overrides.sh
prune_overrides
