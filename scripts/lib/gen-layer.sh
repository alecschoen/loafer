# Shared machinery for generators that produce a patch layer from config.sh
# WITHOUT touching the Chromium tree except where content actually changes.
# Used by gen-branding.sh and gen-privacy.sh.
#
# Model: a generated file f belongs to exactly one layer dir D. Its BASELINE
# is pristine (git HEAD) plus the hunks of every patch in dirs that sort
# BEFORE D (ungoogled's edits, for a 06 or 10 file). Patches in D itself that
# we do not generate, or in dirs sorting AFTER D, must not touch f -- that is
# a layering error, reported loudly. Generators edit a WORK copy of the
# baseline; the patch is BASE vs WORK; the tree gets only files whose content
# differs, guarded so a local edit is never clobbered.
#
# Why not reset-tree + patch-apply: that rewrote ~650 files' mtimes and cost
# the next build 1.5-2.5h for a byte-identical result (2026-09-02).
#
# Usage (from repo root, after `source ./config.sh`):
#   source ./scripts/lib/gen-layer.sh
#   layer_init "$@"                       # parses --no-sync / --force
#   layer_target patches/10-privacy file1 file2 ...
#   ... edit "$WORK/<file>" ...
#   layer_save                            # writes patches for every target
#   layer_override <tree-relative path>   # register an overrides/ file to sync
#   layer_sync                            # tree update, or a dry listing

source ./scripts/lib/patch-order.sh

layer_init() {
  LAYER_SYNC=1; LAYER_FORCE=0
  local a
  for a in "$@"; do
    case "$a" in
      --force)   LAYER_FORCE=1 ;;
      --no-sync) LAYER_SYNC=0 ;;
      *) echo "usage: $0 [--no-sync] [--force]" >&2; exit 2 ;;
    esac
  done
  if [[ $LAYER_SYNC -eq 1 ]] && { pgrep -x siso >/dev/null 2>&1 || pgrep -x autoninja >/dev/null 2>&1; }; then
    echo ">> a build is running: generating patches only, tree left untouched (--no-sync)"
    LAYER_SYNC=0
  fi
  LAYER_TMP="$(mktemp -d)"; trap 'rm -rf "$LAYER_TMP"' EXIT
  BASE="$LAYER_TMP/base"; WORK="$LAYER_TMP/work"; LAYER_OLD="$LAYER_TMP/old"
  mkdir -p "$BASE" "$WORK" "$LAYER_OLD"
  LAYER_FILES=(); LAYER_DIRS=(); LAYER_OVERRIDES=()
  mapfile -t LAYER_ALL_PATCHES < <(all_patches_in_order)
}

_layer_in() { local x="$1"; shift; local y; for y in "$@"; do [[ "$x" == "$y" ]] && return 0; done; return 1; }
_layer_patch_name() { echo "${1//\//-}.patch"; }
# A file as its own repository's HEAD has it: Chromium's, or a checkout of
# its own inside the tree -- DevTools' front end is one (LOAF-292).
_layer_show_head() {
  local f="$1" top
  top="$(git -C "$CHROMIUM_SRC/$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null)" || top="$CHROMIUM_SRC"
  git -C "$top" show "HEAD:$(realpath --relative-to="$top" "$CHROMIUM_SRC/$f")"
}

# layer_target <dir> <file>...  -- register files and build their baselines.
layer_target() {
  local dir="$1"; shift
  local f p pdir
  for f in "$@"; do
    LAYER_FILES+=("$f"); LAYER_DIRS+=("$dir")
    mkdir -p "$BASE/$(dirname "$f")"
    # One an earlier layer's patch makes isn't in HEAD: that patch makes it here
    # too, below, and without one the copy to WORK stops with an error.
    _layer_show_head "$f" > "$BASE/$f" 2>/dev/null || rm -f "$BASE/$f"
    # Remember the previously generated patch (for the tree guard). It stays
    # where it is until layer_save replaces or removes it: deleted here, a run
    # that stopped on an error before saving took the patches with it -- 21 of
    # them, once (LOAF-6).
    local old="$dir/$(_layer_patch_name "$f")"
    if [[ -f "$old" ]]; then mkdir -p "$LAYER_OLD/$dir"; cp "$old" "$LAYER_OLD/$dir/"; fi
  done
  echo ">> baseline for ${#@} file(s) in $dir (tree untouched)"
  for p in "${LAYER_ALL_PATCHES[@]}"; do
    [[ -f "$p" ]] || continue
    pdir="patches/$(echo "${p#patches/}" | cut -d/ -f1)"
    local hits=() t
    while IFS= read -r t; do
      # A target's own generated patch, still in place: it's replaced on save.
      [[ "$p" == "$dir/$(_layer_patch_name "$t")" ]] && continue
      _layer_in "$t" "$@" && hits+=("$t")
    done < <(patch_touches "$p")
    [[ ${#hits[@]} -eq 0 ]] && continue
    if [[ "$pdir" == "$dir" ]]; then
      echo "error: $p is a hand-written patch in $dir touching a GENERATED file (${hits[*]})." >&2
      echo "       One owner per file: fold it into the generator or move the file." >&2; exit 1
    fi
    if [[ ! "$pdir" < "$dir" ]]; then
      echo "error: $p (layer $pdir, after $dir) edits ${hits[*]}, so the $dir baseline is undefined." >&2
      echo "       Generated files must live in a layer AFTER every other layer that edits them." >&2; exit 1
    fi
    python3 ./scripts/lib/filter-patch.py "$p" "${hits[@]}" > "$LAYER_TMP/hunk.patch"
    if ! ( cd "$BASE" && git apply -p1 --whitespace=nowarn "$LAYER_TMP/hunk.patch" 2>/dev/null ); then
      ( cd "$BASE" && patch -p1 --ignore-whitespace --forward --no-backup-if-mismatch -s -i "$LAYER_TMP/hunk.patch" ) \
        || { echo "error: could not apply $p onto the baseline for: ${hits[*]}" >&2; exit 1; }
    fi
    printf '   + %-70s (%s)\n' "${p#patches/}" "${hits[*]##*/}"
  done
  for f in "$@"; do mkdir -p "$WORK/$(dirname "$f")"; cp "$BASE/$f" "$WORK/$f"; done
}

# layer_save -- one patch per changed target, named after its path.
layer_save() {
  local i f dir out
  for i in "${!LAYER_FILES[@]}"; do
    f="${LAYER_FILES[$i]}"; dir="${LAYER_DIRS[$i]}"
    out="$dir/$(_layer_patch_name "$f")"
    if cmp -s "$BASE/$f" "$WORK/$f"; then rm -f "$out"; echo "  (unchanged) $f"; continue; fi
    mkdir -p "$dir"
    { diff -u "$BASE/$f" "$WORK/$f" || true; } \
      | sed -e "1s|.*|--- a/$f|" -e "2s|.*|+++ b/$f|" > "$out"
    echo "  saved $out"
  done
}

layer_override() { LAYER_OVERRIDES+=("$1"); }

# The tree may lag the generated patch by several commits (it is only synced
# when no build runs). Accept the tree file if it equals the baseline, the
# patch we just replaced, or the baseline plus ANY version of this file's
# generated patch in recent repo history. Anything else is a hand edit.
_layer_tree_is_ours() {   # <file> <dir>
  local f="$1" dir="$2" cand rev
  local name; name="$(_layer_patch_name "$f")"
  cmp -s "$BASE/$f" "$CHROMIUM_SRC/$f" && return 0
  local -a versions=()
  [[ -f "$LAYER_OLD/$dir/$name" ]] && versions+=("$LAYER_OLD/$dir/$name")
  for rev in $(git log --format=%H -n 30 -- "$dir/$name" 2>/dev/null); do
    git show "$rev:$dir/$name" > "$LAYER_TMP/hist.patch" 2>/dev/null || continue
    cp "$LAYER_TMP/hist.patch" "$LAYER_TMP/hist.$rev.patch"; versions+=("$LAYER_TMP/hist.$rev.patch")
  done
  for cand in "${versions[@]}"; do
    cp "$BASE/$f" "$LAYER_TMP/expect"
    patch -s --no-backup-if-mismatch "$LAYER_TMP/expect" < "$cand" >/dev/null 2>&1 || continue
    cmp -s "$LAYER_TMP/expect" "$CHROMIUM_SRC/$f" && return 0
  done
  return 1
}

# layer_sync -- write changed files into the tree.
layer_sync() {
  local i f dir src
  if [[ $LAYER_SYNC -eq 0 ]]; then
    local n=0
    echo ">> tree not synced. Re-run with no build running (or --force) to apply:"
    for i in "${!LAYER_FILES[@]}"; do
      f="${LAYER_FILES[$i]}"
      cmp -s "$WORK/$f" "$CHROMIUM_SRC/$f" 2>/dev/null || { echo "   would update $f"; n=$((n+1)); }
    done
    for f in "${LAYER_OVERRIDES[@]}"; do
      cmp -s "overrides/$f" "$CHROMIUM_SRC/$f" 2>/dev/null || { echo "   would update $f (override)"; n=$((n+1)); }
    done
    echo ">> $n file(s) differ from the tree"
    return 0
  fi
  echo ">> syncing the tree"
  local n=0
  for i in "${!LAYER_FILES[@]}"; do
    f="${LAYER_FILES[$i]}"; dir="${LAYER_DIRS[$i]}"
    cmp -s "$WORK/$f" "$CHROMIUM_SRC/$f" && continue
    if [[ $LAYER_FORCE -eq 0 ]] && ! _layer_tree_is_ours "$f" "$dir"; then
      echo "error: $CHROMIUM_SRC/$f has edits that are neither the baseline nor any" >&2
      echo "       generated content from the last 30 commits. Save them" >&2
      echo "       (patch-save.sh) or re-run with --force." >&2
      exit 1
    fi
    cp "$WORK/$f" "$CHROMIUM_SRC/$f"; echo "   updated $f"; n=$((n+1))
  done
  for f in "${LAYER_OVERRIDES[@]}"; do
    cmp -s "overrides/$f" "$CHROMIUM_SRC/$f" 2>/dev/null && continue
    mkdir -p "$CHROMIUM_SRC/$(dirname "$f")"; cp "overrides/$f" "$CHROMIUM_SRC/$f"
    echo "   updated $f (override)"; n=$((n+1))
  done
  echo ">> done: $n file(s) written to the tree, everything else left with its mtime"
}
