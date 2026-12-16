#!/usr/bin/env bash
# Return the Chromium checkout to pristine upstream state.
#
# Why this is not just `git checkout -- .`:
#   1. `checkout -- .` restores from the INDEX, so it silently preserves
#      staged changes. `git apply --3way` stages what it applies.
#   2. Chromium's DEPS are git submodules with their own working trees.
#      A reset in the superproject does not touch them, so patches that
#      landed in v8/, third_party/devtools-frontend/, etc. survive and make
#      the next apply look like "previously applied patch".
#
# Nothing irreplaceable lives in the Chromium tree -- our work is patches in
# this repo -- so a hard reset is the right tool.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

echo ">> resetting superproject"
git -C "$CHROMIUM_SRC" reset --hard HEAD >/dev/null

echo ">> resetting submodules (this takes a minute)"
git -C "$CHROMIUM_SRC" submodule foreach --recursive --quiet \
  'git reset --hard HEAD >/dev/null 2>&1 || true'

echo ">> removing patch debris"
# ONLY untracked files. Chromium tracks 258 legitimate `Cargo.toml.orig`
# files under third_party/rust/chromium_crates_io/vendor/ -- a blanket
# `find -name '*.orig' -delete` destroys real source.
# `|| true`: grep exits 1 when there is no debris, which is the normal case
# and not an error. Under `set -o pipefail` that would abort the script.
{ git -C "$CHROMIUM_SRC" ls-files --others --exclude-standard \
  | grep -E '\.(rej|orig)$' \
  | sed "s|^|$CHROMIUM_SRC/|" \
  | xargs -r rm -f ; } || true

# --- remove files our patches CREATE --------------------------------------
# `git reset --hard` does not touch untracked files, so new files added by a
# previous apply survive and make the next run fail with "already exists".
# We can't use `git clean -fd`: it would delete gclient's DEPS checkouts.
#
# Instead, derive the exact set of created files from the patches themselves
# (a `--- /dev/null` hunk means "creates"), and delete only those, and only
# if git doesn't track them.
echo ">> removing files created by previous patch runs"
CREATED=0
while IFS= read -r rel; do
  [[ -z "$rel" ]] && continue
  f="$CHROMIUM_SRC/$rel"
  [[ -e "$f" ]] || continue
  # Never delete something upstream tracks.
  if git -C "$CHROMIUM_SRC" ls-files --error-unmatch "$rel" >/dev/null 2>&1; then
    continue
  fi
  rm -f "$f"
  CREATED=$(( CREATED + 1 ))
done < <(find patches -name '*.patch' -type f -print0 \
         | xargs -0 -r awk '/^--- \/dev\/null/ { if ((getline line) > 0 && line ~ /^\+\+\+ /) { sub(/^\+\+\+ [ab]\//, "", line); sub(/\t.*$/, "", line); print line } }' \
         | sort -u)
echo ">> removed $CREATED previously-created file(s)"

DIRTY=$(git -C "$CHROMIUM_SRC" diff HEAD --name-only --ignore-submodules=all | wc -l)
# Each submodule's own files only: --recursive visits the nested ones git
# knows about by themselves. A nested gitlink DEPS checks out at its own
# revision (158: webpagereplay's third_party/clang-format/script) differs
# from the parent's record for good, and isn't Loafer's.
SUBS=$(git -C "$CHROMIUM_SRC" submodule foreach --recursive --quiet \
  'git diff HEAD --quiet --ignore-submodules=all 2>/dev/null || echo dirty' | grep -c dirty || true)
echo ">> superproject: $DIRTY modified | dirty submodules: $SUBS"
[[ "$DIRTY" -eq 0 && "$SUBS" -eq 0 ]] || { echo "!! tree still not pristine" >&2; exit 1; }
echo ">> pristine."
