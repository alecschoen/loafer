#!/usr/bin/env python3
"""Whether a newer certificate log list and key pins look right (LOAF-672),
for scripts/refresh-lists.sh.

  check-lists.py <folder now> <folder new>   exit 1 with "refused: why"
  check-lists.py --dates <folder>            "logs 2026-11-16" and "pins ..."
"""
import base64
import datetime
import json
import re
import sys

UTC = datetime.timezone.utc


def refuse(why):
    print("refused: " + why)
    sys.exit(1)


def logs(folder):
    """The list's date, its operators, and the state of each log by its id."""
    d = json.load(open(folder + "/log_list.json", encoding="utf-8"))
    made = datetime.datetime.fromisoformat(d["log_list_timestamp"].replace("Z", "+00:00"))
    states, operators = {}, set()
    for op in d["operators"]:
        for log in op["logs"] + op.get("tiled_logs", []):
            if len(base64.b64decode(log["log_id"], validate=True)) != 32 or not log["key"]:
                raise ValueError("a log without its id or key")
            state, = log["state"]
            states[log["log_id"]] = state
            if state in ("usable", "qualified"):
                operators.add(op["name"])
    return made, operators, states


def pins(folder):
    """The pins' date, the names of the keys, the sets and the pinned sites."""
    lines = [l.strip() for l in open(folder + "/transport_security_state_static.pins", encoding="utf-8")]
    lines = [l for l in lines if l and not l.startswith("#")]
    at = lines.index("PinsListTimestamp")
    made = datetime.datetime.fromtimestamp(int(lines[at + 1]), UTC)
    names = {l for l in lines if re.fullmatch(r"[A-Z][A-Za-z0-9_]*", l)}
    text = open(folder + "/transport_security_state_static_pins.json", encoding="utf-8").read()
    d = json.loads(re.sub(r"(?m)^\s*//.*$", "", text))
    sets = {s["name"]: s for s in d["pinsets"]}
    for s in sets.values():
        for key in s.get("static_spki_hashes", []) + s.get("bad_static_spki_hashes", []):
            if key not in names:
                raise ValueError("the key %s of %s isn't there" % (key, s["name"]))
    sites = {e["name"]: e["pins"] for e in d["entries"]}
    for name, pinset in sites.items():
        if pinset not in sets:
            raise ValueError("%s is pinned to %s, which isn't there" % (name, pinset))
    return made, sets, sites


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    if sys.argv[1] == "--dates":
        print("logs %s" % logs(sys.argv[2])[0].date())
        print("pins %s" % pins(sys.argv[2])[0].date())
        return
    now, new = sys.argv[1:]
    soon = datetime.datetime.now(UTC) + datetime.timedelta(days=1)

    was, _, had = logs(now)
    try:
        made, operators, have = logs(new)
    except (ValueError, KeyError, TypeError) as e:
        refuse("the log list can't be read (%r)" % e)
    if made < was or made > soon:
        refuse("the log list is from %s, the one in use from %s" % (made.date(), was.date()))
    counted = [i for i, s in had.items() if s in ("usable", "qualified")]
    kept = [i for i in counted if have.get(i) in ("usable", "qualified", "readonly")]
    if len(kept) < 0.7 * len(counted) or len(operators) < 4:
        refuse("%d of the %d logs that counted still do, from %d operators"
               % (len(kept), len(counted), len(operators)))
    print("logs %s -> %s, %d of %d still count, %d logs from %d operators"
          % (was.date(), made.date(), len(kept), len(counted), len(have), len(operators)))

    was, _, had = pins(now)
    try:
        made, _, have = pins(new)
    except (ValueError, KeyError, TypeError, IndexError) as e:
        refuse("the pins can't be read (%r)" % e)
    if made < was or made > soon:
        refuse("the pins are from %s, the ones in use from %s" % (made.date(), was.date()))
    kept = [n for n in had if n in have]
    if len(kept) < 0.9 * len(had):
        refuse("%d of the %d pinned sites are still there" % (len(kept), len(had)))
    print("pins %s -> %s, %d of %d sites still there, %d in all"
          % (was.date(), made.date(), len(kept), len(had), len(have)))


main()
