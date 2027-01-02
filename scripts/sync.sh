#!/usr/bin/env bash
# Check out the pinned Chromium version and apply our patches on top.
# The Chromium tree is treated as DISPOSABLE: everything you want to keep
# lives in this repo as a patch.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
export PATH="${DEPOT_TOOLS:-$HOME/depot_tools}:$PATH"

DISCARD=0
TIMES=""
[[ "${1:-}" == "--discard" ]] && DISCARD=1

[[ -d "$CHROMIUM_SRC/.git" ]] || {
  echo "error: no Chromium checkout at $CHROMIUM_SRC" >&2
  echo "run: mkdir -p $CHROMIUM_ROOT && cd $CHROMIUM_ROOT && fetch --nohooks --no-history chromium" >&2
  exit 1; }

# Refuse to blow away uncommitted work unless told to.
# What counts as "work you'd lose" is exactly what patch-save.sh can capture:
# MODIFIED TRACKED FILES. Untracked paths are gclient-managed DEPS checkouts
# and overrides/ copies; submodule gitlinks are routine DEPS bookkeeping.
# Flagging either would make this guard fire on every single sync.
if [[ -n "$(git -C "$CHROMIUM_SRC" diff HEAD --name-only --ignore-submodules=all)" ]]; then
  if [[ $DISCARD -eq 0 ]]; then
    echo "error: $CHROMIUM_SRC has local modifications." >&2
    echo "  Save them first:  ./scripts/patch-save.sh <category>" >&2
    echo "  Or discard them:  ./scripts/sync.sh --discard" >&2
    git -C "$CHROMIUM_SRC" diff HEAD --name-only --ignore-submodules=all | head -30 >&2
    exit 1
  fi
  echo ">> discarding local changes in Chromium tree"
  # Every patched file is about to be written again. Those that come out the
  # same get their time back at the end, or the build would recompile all
  # that includes them (LOAF-423).
  TIMES="$(mktemp)"
  trap 'rm -f "$TIMES"' EXIT
  python3 scripts/lib/keep-times.py record "$CHROMIUM_SRC" "$TIMES"
  # reset-tree.sh, not `git reset --hard`: a hard reset restores tracked files
  # but leaves behind every file a previous patch run CREATED. Those linger as
  # untracked content, later patches in the series find context that should
  # not be there, and the run reports failures that are pure noise -- the M153
  # bump reported 52 failures from a hard-reset tree and 10 from a properly
  # reset one, with all 109 ungoogled patches fine in the second case. The
  # false failures bury the real ones.
  #
  # It also handles staged changes (git apply --3way stages what it applies)
  # and dirty submodule working trees, and it does NOT `git clean -fd`, which
  # would delete every gclient-managed DEPS checkout and cost hours.
  ./scripts/reset-tree.sh
fi

echo ">> fetching Chromium $CHROMIUM_VERSION"
git -C "$CHROMIUM_SRC" fetch --depth 1 origin "+refs/tags/$CHROMIUM_VERSION:refs/tags/$CHROMIUM_VERSION"

# A dependency that lived in DEPS can move into the main repository upstream:
# aria-practices did between M152 and M153. Its old gclient checkout is then
# untracked here and sits exactly where the new tag's tracked copy goes, so
# checkout refuses and the upgrade stops on something that reads like a merge
# conflict but is not one.
#
# Clearing these is safe in a way `git clean -fd` is not: we remove only the
# paths git itself names as blocking, never the whole tree. Our own work is
# always MODIFIED TRACKED FILES, which the guard above has already dealt with.
# Anything DEPS still wants is restored by the gclient sync below.
CHECKOUT_ERR="$(mktemp)"
trap 'rm -f "$CHECKOUT_ERR" ${TIMES:+"$TIMES"}' EXIT
if ! git -C "$CHROMIUM_SRC" checkout "refs/tags/$CHROMIUM_VERSION" 2>"$CHECKOUT_ERR"; then
  cat "$CHECKOUT_ERR" >&2
  if ! grep -q 'untracked working tree files would be overwritten' "$CHECKOUT_ERR"; then
    exit 1
  fi
  echo ">> clearing stale dependency checkouts that the new tag now tracks"
  while IFS= read -r rel; do
    [[ -n "$rel" ]] || continue
    # Remove the whole gclient checkout, not one file out of it: leaving its
    # .git behind gives gclient a half-populated repo to trip over.
    target="$rel"
    probe="$(dirname "$rel")"
    while [[ "$probe" != "." && "$probe" != "/" ]]; do
      if [[ -e "$CHROMIUM_SRC/$probe/.git" ]]; then
        target="$probe"
        break
      fi
      probe="$(dirname "$probe")"
    done
    # Never step outside the Chromium tree, and never take the tree itself.
    case "$target" in
      ""|"."|"/"|/*|*..*) echo "   refusing to remove '$target'" >&2; exit 1 ;;
    esac
    if [[ -e "$CHROMIUM_SRC/$target" ]]; then
      echo "   rm -rf $target"
      rm -rf "${CHROMIUM_SRC:?}/$target"
    fi
  done < <(sed -n 's/^\t\(.*\)$/\1/p' "$CHECKOUT_ERR" | sort -u)
  git -C "$CHROMIUM_SRC" checkout "refs/tags/$CHROMIUM_VERSION"
fi

# chromium.googlesource.com rate-limits anonymous clients ("shared_anonymous",
# HTTP 429). gclient's default parallelism trips it on a cold sync, so keep
# jobs low and retry -- the quota is short-term and clears on its own.
JOBS="${GCLIENT_JOBS:-4}"
# --discard has to mean every repo, not just the top one. Our patches modify
# DEPS checkouts as well (the ungoogled series touches devtools-frontend, v8
# and angle), and gclient refuses to update a managed repo that has local
# changes -- so a milestone bump stopped with "You have uncommitted changes"
# in a sub-checkout the reset above never reached. Everything we want to keep
# is a patch in this repo, so resetting them is exactly what was asked for.
RESET=()
[[ $DISCARD -eq 1 ]] && RESET=(--reset)
echo ">> gclient sync -j$JOBS ${RESET[*]} (this pulls DEPS; slow the first time)"
ATTEMPT=1; MAX=5
until ( cd "$CHROMIUM_ROOT" && gclient sync --with_branch_heads --with_tags -D --nohooks "${RESET[@]}" -j"$JOBS" ); do
  if [[ $ATTEMPT -ge $MAX ]]; then
    echo "!! gclient sync failed after $MAX attempts" >&2
    echo "   If these are 429s, wait 10-15 min and re-run; the sync resumes." >&2
    exit 1
  fi
  BACKOFF=$(( ATTEMPT * 60 ))
  echo ">> sync attempt $ATTEMPT/$MAX failed; retrying in ${BACKOFF}s (resumes where it stopped)"
  sleep "$BACKOFF"
  ATTEMPT=$(( ATTEMPT + 1 ))
done

# The Windows toolchain's mapping, from the version just checked out (LOAF-466).
win_toolchain_env
echo ">> running hooks (downloads clang, sysroot, node, the Windows toolchain)"
( cd "$CHROMIUM_ROOT" && gclient runhooks ) || {
  echo "!! hooks failed. Most common cause on Arch is missing build deps:" >&2
  echo "   sudo pacman -S --needed base-devel python nodejs npm gperf jdk-openjdk pkgconf" >&2
  exit 1; }

# With patches that no longer fit too: an upgrade fixes those and syncs again,
# and the files the others made have to keep their time through both.
RC=0
./scripts/patch-apply.sh || RC=$?
[[ -z "$TIMES" ]] || python3 scripts/lib/keep-times.py restore "$CHROMIUM_SRC" "$TIMES"
[[ $RC -eq 0 ]] || exit "$RC"
echo ">> sync complete."
