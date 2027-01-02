#!/usr/bin/env bash
# The newest certificate log list and key pins for the next build (LOAF-672).
#
# Chromium stops going by both 70 days after they were made, and its source
# has them as old as the version Loafer is on. So a Release takes the newest
# from Chromium's own source, on GitHub: three small files, written as
# overrides/ only when they are newer than what is there and look right --
#
#   - Chromium's own script reads the log list, every operator and log has
#     what it needs, and most of the logs that counted still do;
#   - every key a pin names is there, and most of the pinned sites still are;
#   - neither is from the future.
#
# Refused or not reachable, everything stays as it was, and it says why.
#
#   scripts/refresh-lists.sh               fetch, check, write
#   scripts/refresh-lists.sh --from <dir>  the three files from a folder (for
#                                          its own check, verify-lists.sh)
#   scripts/refresh-lists.sh --dates       when the ones in use were made
#
# Exit 0 with the newest in place, 1 refused, 2 not reachable.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
FROM=""; MODE=fetch
case "${1:-}" in
  --from) FROM="$(cd "$2" && pwd)" ;;
  --dates) MODE=dates ;;
  "") ;;
  *) echo "usage: $0 [--from <dir> | --dates]" >&2; exit 1 ;;
esac
URL=https://raw.githubusercontent.com/chromium/chromium/main
LISTS=(
  components/certificate_transparency/data/log_list.json
  net/http/transport_security_state_static.pins
  net/http/transport_security_state_static_pins.json
)
WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT
mkdir "$WORK/new" "$WORK/now"

for f in "${LISTS[@]}"; do
  n="${f##*/}"
  if [[ -f "overrides/$f" ]]; then cp "overrides/$f" "$WORK/now/$n"
  else git -C "$CHROMIUM_SRC" show "HEAD:$f" > "$WORK/now/$n"; fi
done
if [[ $MODE == dates ]]; then
  exec python3 -I scripts/lib/check-lists.py --dates "$WORK/now"
fi
for f in "${LISTS[@]}"; do
  n="${f##*/}"
  if [[ -n "$FROM" ]]; then cp "$FROM/$n" "$WORK/new/$n"
  elif ! curl -fsS --proto '=https' --max-time 60 --max-filesize 5000000 -o "$WORK/new/$n" "$URL/$f"; then
    echo "error: $n couldn't be fetched; the lists stay as they are" >&2
    exit 2
  fi
done

out="$(python3 -I scripts/lib/check-lists.py "$WORK/now" "$WORK/new")" || { echo "$out" >&2; exit 1; }
echo "$out"
# Chromium's own reader, which the build runs too.
if ! python3 -I "$CHROMIUM_SRC/components/certificate_transparency/tools/make_ct_known_logs_list.py" \
     "$WORK/new/log_list.json" "$WORK/logs.h" > "$WORK/read.txt" 2>&1; then
  echo "refused: Chromium's script can't read the new log list: $(tail -1 "$WORK/read.txt")" >&2
  exit 1
fi
for f in "${LISTS[@]}"; do
  n="${f##*/}"
  cmp -s "$WORK/new/$n" "$WORK/now/$n" && continue
  mkdir -p "overrides/${f%/*}"
  cp "$WORK/new/$n" "overrides/$f"
  echo "   newer: $f"
done
