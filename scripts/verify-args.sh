#!/usr/bin/env bash
# GN hard-fails on args that don't exist in the tree, and args get renamed or
# removed between milestones. This checks every arg we set is still real
# BEFORE you burn an hour discovering it at gn gen time.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
export PATH="$HOME/depot_tools:$PATH"

OUT="out/$OUT_DIR"
[[ -d "$CHROMIUM_SRC/$OUT" ]] || {
  echo "error: $OUT doesn't exist yet. Run scripts/build.sh once first." >&2
  exit 1; }

echo ">> collecting known args from the tree"
KNOWN=$(cd "$CHROMIUM_SRC" && gn args "$OUT" --list --short 2>/dev/null | awk '{print $1}')

BAD=0
# The out dir's own platform's args (LOAF-465): another platform's are
# checked against that platform's out dir, where they mean something.
T=$(sed -nE 's/^[[:space:]]*target_os[[:space:]]*=[[:space:]]*"([a-z]+)".*/\1/p' \
  "$CHROMIUM_SRC/$OUT/args.gn" 2>/dev/null | tail -1)
case "$T" in linux|win|mac) ;; *) T=linux ;; esac
for f in build/args/common.gni "build/args/$T.gni"; do
  [[ -f "$f" ]] || continue
  while read -r arg; do
    [[ -z "$arg" ]] && continue
    if ! grep -qx -- "$arg" <<<"$KNOWN"; then
      echo "  UNKNOWN: $arg   ($f)"
      BAD=1
    fi
  done < <(grep -oE '^[a-z_][a-z0-9_]*[[:space:]]*=' "$f" | sed 's/[[:space:]]*=//')
done

[[ $BAD -eq 0 ]] && echo ">> all args valid for Chromium $CHROMIUM_VERSION" || {
  echo; echo "!! fix the args above before building" >&2; exit 1; }
