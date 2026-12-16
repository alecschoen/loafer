#!/usr/bin/env bash
# Regenerate patch files from whatever you've changed in the Chromium tree.
# One patch per source file, named after its path (Brave's convention) so
# conflicts during an upgrade are localised and readable.
#
#   ./scripts/patch-save.sh 10-privacy
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

CATEGORY="${1:-}"
if [[ -z "$CATEGORY" ]]; then
  echo "usage: $0 <category> [path ...]   (existing: $(ls -1 patches | tr '\n' ' '))" >&2
  echo "" >&2
  echo "  With no paths, saves EVERY modified tracked file. That is only" >&2
  echo "  correct on a tree with no other patches applied -- with the" >&2
  echo "  vendored set applied it would re-save all ~650 of them." >&2
  echo "  Pass explicit paths when working on top of vendored patches." >&2
  exit 1
fi
mkdir -p "patches/$CATEGORY"

shift
if [[ $# -gt 0 ]]; then
  # Explicit paths: only save these, and only if they actually differ.
  CHANGED=()
  for f in "$@"; do
    rel="${f#"$CHROMIUM_SRC/"}"
    if git -C "$CHROMIUM_SRC" diff HEAD --quiet -- "$rel" 2>/dev/null; then
      echo "!! no changes in $rel -- skipping" >&2
    else
      CHANGED+=("$rel")
    fi
  done
else
  mapfile -t CHANGED < <(git -C "$CHROMIUM_SRC" diff HEAD --name-only --diff-filter=M)
  if [[ ${#CHANGED[@]} -gt 20 ]]; then
    echo "!! ${#CHANGED[@]} modified files. If the vendored patch set is applied," >&2
    echo "   this would re-save all of it. Pass explicit paths instead:" >&2
    echo "     $0 $CATEGORY <path> [path ...]" >&2
    exit 1
  fi
fi

if [[ ${#CHANGED[@]} -eq 0 ]]; then
  echo ">> nothing to save"
  exit 0
fi

for f in "${CHANGED[@]}"; do
  name="${f//\//-}.patch"
  out="patches/$CATEGORY/$name"
  git -C "$CHROMIUM_SRC" diff HEAD --src-prefix=a/ --dst-prefix=b/ -- "$f" > "$out"
  echo "  saved $out"
done
echo
echo ">> ${#CHANGED[@]} patch(es) saved to patches/$CATEGORY/"
echo "   NOTE: new (untracked) files are not patches -- put those in overrides/"
echo "   and copy them in during sync. See docs/patching.md."
