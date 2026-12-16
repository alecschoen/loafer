#!/usr/bin/env bash
# Apply our patches to the Chromium tree.
#
# Patch ORDER matters. Each top-level directory under patches/ is processed
# in lexical order, but WITHIN a directory:
#   - if a `series` file exists, it defines the order (one path per line,
#     relative to that directory; blank lines and #-comments ignored)
#   - otherwise, patches apply in lexical order
#
# Upstream patch sets (ungoogled-chromium) ship a series file and applying
# out of order produces conflicts that look like broken patches but aren't.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh

# --- precondition: pristine tree -----------------------------------------
# Patches are authored against pristine upstream source and are applied as an
# all-or-nothing set. Applying onto a partially-patched tree produces
# meaningless failures. sync.sh guarantees this by construction.
if [[ "${1:-}" != "--force" ]]; then
  DIRTY="$(git -C "$CHROMIUM_SRC" diff HEAD --name-only --ignore-submodules=all | wc -l)"
  if [[ "$DIRTY" -ne 0 ]]; then
    echo "error: $CHROMIUM_SRC has $DIRTY modified file(s); patches need a pristine tree." >&2
    echo "  Reset it:  git -C $CHROMIUM_SRC reset --hard HEAD" >&2
    echo "  (Save any real work first: ./scripts/patch-save.sh <category>)" >&2
    exit 1
  fi
fi

# --- overrides: brand-new files we add to the tree ------------------------
# A patch is the wrong tool for a file Chromium doesn't have -- and a poor one
# for binary assets it does have. Anything under overrides/ is copied verbatim
# into the tree, whether or not upstream tracks that path.
#
# This MUST run after the pristine check: overriding a tracked file (the icons
# overwrite chrome/app/theme/chromium/product_logo_*.png) dirties the tree, so
# copying first makes the precondition fail on its own side effect.
if [[ -d overrides ]] && [[ -n "$(find overrides -type f -print -quit)" ]]; then
  echo ">> copying overrides/ into the tree"
  ( cd overrides && find . -type f -print0 ) | while IFS= read -r -d '' f; do
    # ./README.md documents this directory; it is not a tree override.
    # (Copying it would clobber Chromium's own top-level README.)
    [[ "$f" == "./README.md" ]] && continue
    dest="$CHROMIUM_SRC/${f#./}"
    mkdir -p "$(dirname "$dest")"
    # Content-preserving: an identical file keeps its mtime, so the next
    # build does not recompile everything that includes it.
    cmp -s "overrides/${f#./}" "$dest" 2>/dev/null || cp "overrides/${f#./}" "$dest"
  done
fi
# And the tree copies of overrides since deleted from overrides/ (LOAF-267).
source ./scripts/lib/prune-overrides.sh
prune_overrides

shopt -s nullglob

# resolve_order / all_patches_in_order live in scripts/lib/patch-order.sh,
# shared with gen-branding.sh so both agree on application order.
source ./scripts/lib/patch-order.sh

# Apply a single patch, echoing how it went: git | patch | done | fail
#
# Both engines are CHECKED before they are run. A failed `git apply --3way`
# writes conflict markers into the tree, so probing with the real thing would
# corrupt the checkout on every patch that needs the fallback.
#
# Why two engines: our own patches are git-generated and `git apply` handles
# them best. Upstream sets (ungoogled-chromium) are authored for GNU patch,
# which accepts diff formats `git apply` strictly rejects -- upstream applies
# them with `patch -p1 --ignore-whitespace`, so we do too rather than fight it.
apply_one() {
  local abs="$1"
  if git -C "$CHROMIUM_SRC" apply --check "$abs" 2>/dev/null; then
    git -C "$CHROMIUM_SRC" apply --whitespace=nowarn "$abs" 2>/dev/null && { echo git; return; }
  fi
  if ( cd "$CHROMIUM_SRC" && patch -p1 --ignore-whitespace --forward --dry-run \
         --no-backup-if-mismatch -i "$abs" ) >/dev/null 2>&1; then
    ( cd "$CHROMIUM_SRC" && patch -p1 --ignore-whitespace --forward \
         --no-backup-if-mismatch -i "$abs" ) >/dev/null 2>&1 && { echo patch; return; }
  fi
  echo fail
}

# NOTE: there is deliberately no "already applied?" check here.
#
# The obvious one -- `git apply --reverse --check` -- returns TRUE on a clean
# tree for deletion-style patches (their reversed hunks find a plausible
# anchor anyway). That turns into SILENTLY SKIPPING real patches while
# reporting success: a browser you believe is ungoogled but isn't.
#
# A silent skip of a privacy patch is far worse than a loud failure, so we
# require a pristine tree instead and apply unconditionally.

TOTAL=0; APPLIED=0; FALLBACK=0
FAILED=()
MISSING=()

for dir in patches/*/; do
  dir="${dir%/}"
  [[ -d "$dir" ]] || continue
  mapfile -t LIST < <(resolve_order "$dir")
  [[ ${#LIST[@]} -eq 0 ]] && continue

  if [[ -f "$dir/series" ]]; then
    echo ">> $dir (${#LIST[@]} patches, series order)"
  else
    echo ">> $dir (${#LIST[@]} patches, lexical order)"
  fi

  for p in "${LIST[@]}"; do
    TOTAL=$(( TOTAL + 1 ))
    if [[ ! -f "$p" ]]; then
      MISSING+=("$p")
      continue
    fi
    case "$(apply_one "$PWD/$p")" in
      git)   APPLIED=$(( APPLIED + 1 )) ;;
      patch) APPLIED=$(( APPLIED + 1 )); FALLBACK=$(( FALLBACK + 1 )) ;;
      *)     FAILED+=("$p") ;;
    esac
  done
done

if [[ $TOTAL -eq 0 ]]; then
  echo ">> no patches yet (expected before milestone 1)"
  exit 0
fi

echo ">> $APPLIED/$TOTAL applied ($FALLBACK via GNU patch fallback), ${#FAILED[@]} failed, ${#MISSING[@]} missing"

if [[ ${#MISSING[@]} -gt 0 ]]; then
  echo "!! listed in a series file but not on disk:" >&2
  printf '   %s\n' "${MISSING[@]}" >&2
fi
if [[ ${#FAILED[@]} -gt 0 ]]; then
  echo "!! failed to apply:" >&2
  printf '   %s\n' "${FAILED[@]}" >&2
  echo "   Resolve conflict markers in $CHROMIUM_SRC, then patch-save.sh." >&2
fi
[[ ${#FAILED[@]} -eq 0 && ${#MISSING[@]} -eq 0 ]] || exit 1

# --- translation patches ---------------------------------------------------
# Not kept in git (LOAF-6): gen-translations.py makes them, exactly, from
# Chromium's own string files, and they'd be ~20 MB per Chromium version. A
# fresh checkout has none, so the two generators that own them run now: they
# write the patches and put the translations into the tree.
if ! compgen -G "patches/06-branding-strings/*.xtb.patch" >/dev/null; then
  echo ">> translation patches aren't in the repository: generating them"
  ./scripts/gen-branding.sh
  ./scripts/gen-privacy.sh
fi

# --- Rust crates (LOAF-381) ------------------------------------------------
# adblock-rust and what it needs, brought in by Chromium's own crate tool
# with Loafer's settings: derived, so not kept in git, as the translations
# aren't. The crates' patches came in with the overrides above.
./scripts/gen-crates.sh
