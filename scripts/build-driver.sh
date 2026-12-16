#!/usr/bin/env bash
# Runs scripts/build.sh through a private copy, so editing the script while a
# build runs can't corrupt the run in flight. bash reads a script lazily: a
# mid-run edit once shifted the read offset and made a green 2h build report
# exit 127 on the text of an unrelated line (docs/interrupted-builds.md).
# Arguments go to build.sh unchanged; OUT_DIR and LOAFER_TARGET as there.
export PATH="${DEPOT_TOOLS:-$HOME/depot_tools}:$PATH"
cd "$(dirname "$(readlink -f "$0")")/.." || exit 1
# The copy has to sit in scripts/: build.sh finds the repo from its own path
# (cd "$(dirname $0)/.."), so a copy in /tmp would cd to / and fail.
SNAP="$PWD/scripts/.inflight-build.sh"
cp scripts/build.sh "$SNAP"
chmod +x "$SNAP"
echo "=== build started: $(date -Is) ==="
bash "$SNAP" "$@"
rc=$?
rm -f "$SNAP"
echo "=== build exit: $rc at $(date -Is) ==="
exit $rc
