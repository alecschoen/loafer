# Sourced by sync-overrides.sh and patch-apply.sh after they copy overrides/
# into the tree (LOAF-267): removes the tree copies of overrides that have
# since been deleted from overrides/. Copying only ever adds, so without this
# a dropped override stays in the tree for good, as LOAF-191's three settings
# pages did.
#
# Works from Loafer's git history, not a state file: a path deleted under
# overrides/ in any commit, absent from this checkout's overrides/, whose
# tree copy exists and isn't tracked by Chromium, is deleted, with any
# directory it leaves empty. A branch that still has the override keeps it.
# A tracked file -- an override of an upstream file -- is only named: the fix
# there is restoring upstream's, not deleting it.
#
#   prune_overrides [--dry-run]     (cwd: the Loafer checkout)

prune_overrides() {
  local dry=0 rel dest dir pruned=0
  [[ "${1:-}" == "--dry-run" ]] && dry=1
  while IFS= read -r rel; do
    [[ -n "$rel" && "$rel" != "README.md" ]] || continue
    [[ -e "overrides/$rel" ]] && continue
    dest="$CHROMIUM_SRC/$rel"
    [[ -f "$dest" ]] || continue
    dir="$(dirname "$dest")"
    # Asked of the repo that holds it: v8, third_party/* are their own.
    if git -C "$dir" ls-files --error-unmatch "$(basename "$dest")" >/dev/null 2>&1; then
      echo "   kept $rel: Chromium tracks it; restore upstream's by hand if the override is gone for good"
      continue
    fi
    if (( dry )); then
      echo "   would remove $rel"
    else
      rm -f "$dest"
      rmdir -p --ignore-fail-on-non-empty "$dir" 2>/dev/null || true
      echo "   removed $rel (no longer in overrides/)"
    fi
    pruned=$((pruned + 1))
  done < <(git log --all --diff-filter=D --name-only --format= -- overrides/ |
             sed -n 's|^overrides/||p' | sort -u)
  (( pruned == 0 )) || echo ">> $pruned dropped override(s) $( (( dry )) && echo "to remove" || echo "removed") from the tree"
}
