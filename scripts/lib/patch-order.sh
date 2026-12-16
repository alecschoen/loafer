# Shared: the one definition of patch application order.
# Sourced by patch-apply.sh (applies) and gen-branding.sh (rebuilds a
# baseline without touching the tree). Two copies of this logic drifted once
# and produced a patch that applied in one and failed in the other.
#
# Order: top-level directories under patches/ in lexical order; WITHIN a
# directory a `series` file defines the order if present (one path per line,
# relative to the directory, blanks and #-comments ignored), else lexical.

# resolve_order <dir>  -- that directory's patches, ordered, one per line.
resolve_order() {
  local dir="$1"
  if [[ -f "$dir/series" ]]; then
    sed -e 's/#.*//' -e 's/[[:space:]]*$//' "$dir/series" \
      | grep -v '^$' \
      | while IFS= read -r rel; do echo "$dir/$rel"; done
  else
    find "$dir" -name '*.patch' -type f | sort
  fi
}

# all_patches_in_order  -- every patch in the repo, in application order.
all_patches_in_order() {
  local dir
  for dir in patches/*/; do
    dir="${dir%/}"
    [[ -d "$dir" ]] || continue
    resolve_order "$dir"
  done
}

# patch_touches <patch> -- the tree-relative paths a patch modifies/creates.
patch_touches() {
  grep -E '^\+\+\+ ' "$1" | sed -E 's|^\+\+\+ (b/)?||; s|[[:space:]].*$||' | grep -v '^/dev/null$' | sort -u
}
