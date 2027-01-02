#!/usr/bin/env bash
# scripts/refresh-lists.sh takes the newest certificate log list and pins, and
# refuses ones that don't look right (LOAF-672). Offline: the lists in use,
# changed a little, stand in for Chromium's newest. Nothing here is written to
# overrides/ -- it works on a copy of the scripts.
#
#   scripts/verify-lists.sh
set -uo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
T="$(mktemp -d)"
trap 'rm -rf -- "$T"' EXIT
RC=0
ok() { echo "  ok   $1"; }
bad() { echo "  FAIL $1"; RC=1; }

mkdir -p "$T/repo/scripts/lib" "$T/good"
cp scripts/refresh-lists.sh "$T/repo/scripts/"
cp scripts/lib/check-lists.py "$T/repo/scripts/lib/"
sed "s|^CHROMIUM_SRC=.*|CHROMIUM_SRC=\"$CHROMIUM_SRC\"|" config.sh > "$T/repo/config.sh"
for f in components/certificate_transparency/data/log_list.json \
         net/http/transport_security_state_static.pins net/http/transport_security_state_static_pins.json; do
  git -C "$CHROMIUM_SRC" show "HEAD:$f" > "$T/good/${f##*/}"
done
run() { "$T/repo/scripts/refresh-lists.sh" "$@" 2>&1; }

# A newer pair: a day later than the tree's own.
python3 -I - "$T/good" <<'P'
import datetime, json, re, sys
p = sys.argv[1] + "/log_list.json"
d = json.load(open(p))
t = datetime.datetime.fromisoformat(d["log_list_timestamp"].replace("Z", "+00:00")) + datetime.timedelta(days=1)
d["log_list_timestamp"] = t.strftime("%Y-%m-%dT%H:%M:%SZ")
json.dump(d, open(p, "w"), indent=2)
p = sys.argv[1] + "/transport_security_state_static.pins"
s = open(p).read()
s = re.sub(r"(?m)^(PinsListTimestamp\n)(\d+)", lambda m: m[1] + str(int(m[2]) + 86400), s)
open(p, "w").write(s)
P

# change <name> <python on the text s, of file f>: a bad copy, which must be refused.
refused() {
  local what="$1" file="$2" code="$3" want="$4" out rc
  rm -rf -- "$T/bad"; cp -r "$T/good" "$T/bad"
  python3 -I -c "
import json, re, sys
p = sys.argv[1]; s = open(p).read()
$code
open(p, 'w').write(s)" "$T/bad/$file"
  out="$(run --from "$T/bad")"; rc=$?
  if [[ $rc == 1 && "$out" == *"refused: "*$want* && ! -d "$T/repo/overrides" ]]; then
    ok "$what: ${out##*refused: }"
  else
    bad "$what (exit $rc): $out"
  fi
}
L=log_list.json P=transport_security_state_static.pins J=transport_security_state_static_pins.json
refused "half a file" $L "s = s[:len(s)//2]" "can't be read"
refused "an older log list" $L "s = re.sub(r'(log_list_timestamp\": \")\d{4}', r'\g<1>2024', s)" "from 2024"
refused "a log list from the future" $L "s = re.sub(r'(log_list_timestamp\": \")\d{4}', r'\g<1>2099', s)" "from 2099"
refused "most logs gone" $L "d = json.loads(s); d['operators'] = d['operators'][:2]; s = json.dumps(d)" "still do"
refused "most logs no longer trusted" $L "s = s.replace('\"usable\"', '\"rejected\"').replace('\"qualified\"', '\"rejected\"')" "still do"
refused "a key that isn't there" $J "s = s.replace('\"static_spki_hashes\": [', '\"static_spki_hashes\": [\"NoSuchKey\", ', 1)" "NoSuchKey"
refused "older pins" $P "s = re.sub(r'(?m)^(PinsListTimestamp\n)\d+', r'\g<1>1600000000', s)" "from 2020"
refused "most pinned sites gone" $J "i = s.rindex('\"entries\": ['); s = s[:i] + '\"entries\": [{\"name\": \"google.com\", \"pins\": \"google\"}]}'" "still there"

out="$(run --from "$T/good")"; rc=$?
n=$(find "$T/repo/overrides" -type f 2>/dev/null | wc -l)
[[ $rc == 0 && $n == 2 ]] && ok "newer ones are taken (${n} files; the third hadn't changed)" || bad "newer ones (exit $rc, $n files): $out"
cp -r "$T/repo/overrides" "$T/before"
out="$(run --from "$T/good")"; rc=$?
[[ $rc == 0 && "$out" != *"newer:"* ]] && diff -r "$T/before" "$T/repo/overrides" >/dev/null && ok "the same again: nothing changes" || bad "again (exit $rc): $out"
(( RC == 0 )) && echo "all checks passed: the lists" || echo "the lists: failures above"
exit $RC
