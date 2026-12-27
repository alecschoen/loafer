#!/usr/bin/env python3
"""What update.py must refuse, tried with Mozilla's real list, altered.

  test_update.py <reader>

Needs the internet: Mozilla's list and the sites it is tried on. Publishes
into a folder; nothing leaves this computer.
"""
import copy
import json
import pathlib
import sys
import tempfile

import update

reader = sys.argv[1]
failed = 0


def check(what, wanted, do):
    """`wanted`: a word of the refusal, or None for all right."""
    global failed
    try:
        do()
        said = None
    except update.Wrong as e:
        said = str(e)
    right = said is None if wanted is None else said is not None and wanted in said
    failed += not right
    print(f"  {'ok  ' if right else 'FAIL'} {what}" + (f": {said}" if said else ""))


with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    changeset = json.loads(update.get(update.INDEX))
    store = update.Folder(tmp / "published")
    n = 0

    def publish(index=changeset, files=update.FILES, root=update.ROOT, work=None):
        global n
        n += 1
        path = tmp / f"index-{n}.json"
        path.write_text(json.dumps(index))
        work = work or tmp / "work"
        work.mkdir(exist_ok=True)
        update.publish(store, reader, work, path.as_uri(), files, root)

    def altered(change):
        index = copy.deepcopy(changeset)
        change(index)
        return index

    check("one letter of the index changed", "signature is wrong",
          lambda: publish(altered(lambda i: i["changes"][0].update(channel="defaulT"))))
    check("an older index under a new time", "signature is wrong",
          lambda: publish(altered(lambda i: i.update(timestamp=i["timestamp"] + 1))))
    check("another root than Mozilla's", "root", lambda: publish(root="0" * 64))
    signer, update.SIGNER = update.SIGNER, "someone.content-signature.mozilla.org"
    check("another signer at Mozilla", "someone else", publish)
    update.SIGNER = signer
    check("nothing was published by any of them", None,
          lambda: store.names() and (_ for _ in ()).throw(update.Wrong(str(store.names()))))

    check("the real list", None, publish)
    names = store.names()
    kept = json.loads(store.read("list.json"))

    # From here on "published" is a list a minute older, so the real one is new.
    def older():
        before = copy.deepcopy(kept)
        before["changeset"]["timestamp"] -= 60000
        (store.path / "list.json").write_text(json.dumps(before))

    older()
    first = sorted(names - {"list.json"})[0]
    bad = tmp / "bad"
    bad.mkdir()
    for record in changeset["changes"]:
        path = bad / record["attachment"]["location"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x" * record["attachment"]["size"])
    check("a file that isn't the signed one", "isn't the one Mozilla signed",
          lambda: publish(files=bad.as_uri() + "/", work=tmp / "empty"))
    cancelled, known = update.CANCELLED, update.WELL_KNOWN
    update.WELL_KNOWN = known + ["revoked.badssl.com"]
    check("a well-known site called cancelled", "would be blocked", publish)
    update.WELL_KNOWN, update.CANCELLED = known, ["github.com"]
    check("no cancelled site found cancelled", "not one site", publish)
    update.CANCELLED = cancelled
    check("the last good list is still there", None,
          lambda: store.names() == names or (_ for _ in ()).throw(update.Wrong("it isn't")))
    newer = copy.deepcopy(kept)
    newer["changeset"]["timestamp"] += 60000
    (store.path / "list.json").write_text(json.dumps(newer))
    check("Mozilla's older than the published one", "older than", publish)
    # A format Mozilla's reader doesn't know: its version is the first byte.
    strange = tmp / "strange.filter"
    strange.write_bytes(b"\x09\x00" + (store.path / first).read_bytes()[2:])
    check("a file in an unknown format", "format", lambda: update.check_list(reader, [strange]))

    # The watch, from outside.
    (store.path / "list.json").write_text(json.dumps(kept))
    address, seen = store.path.as_uri(), tmp / "seen"
    seen.mkdir()
    check("the watch: all right", None, lambda: update.watch(address, reader, seen, update.ROOT))
    update.STALE_HOURS = -1000
    check("the watch: an old list", "no new list", lambda: update.watch(address, reader, seen, update.ROOT))
    update.STALE_HOURS = 48
    (store.path / first).write_bytes(b"x")
    (seen / first).unlink()
    check("the watch: a damaged file", "isn't the one", lambda: update.watch(address, reader, seen, update.ROOT))

print("all right" if not failed else f"{failed} failed")
sys.exit(bool(failed))
