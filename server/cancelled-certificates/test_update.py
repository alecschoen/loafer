#!/usr/bin/env python3
"""What update.py must refuse, tried with Mozilla's real lists, altered.

  test_update.py <reader>

Needs the internet: Mozilla's lists and the sites they are tried on. Publishes
into a folder; nothing leaves this computer.
"""
import base64
import copy
import functools
import hashlib
import http.server
import json
import pathlib
import subprocess
import sys
import tempfile
import threading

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
    update.WELL_KNOWN = known + cancelled  # Whichever of them is up.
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

# OneCRL, the other list.
with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    changeset = json.loads(update.get(update.ONECRL_INDEX))
    store = update.Folder(tmp / "published")
    work = tmp / "work"
    work.mkdir()
    n = 0

    def onecrl(index=changeset, root=update.ROOT):
        global n
        n += 1
        path = tmp / f"index-{n}.json"
        path.write_text(json.dumps(index))
        update.publish_onecrl(store, work, path.as_uri(), root)

    def published():
        return json.loads(store.read(update.ONECRL))

    def put(change):
        index = copy.deepcopy(kept)
        change(index)
        store.path.joinpath(update.ONECRL).write_text(json.dumps(index))

    def expect(right, what):
        if not right:
            raise update.Wrong(what)

    print("OneCRL")
    fewer = copy.deepcopy(changeset)
    fewer["changes"].pop()
    check("a record taken out", "signature is wrong", lambda: onecrl(fewer))
    check("an older one under a new time", "signature is wrong",
          lambda: onecrl({**changeset, "timestamp": changeset["timestamp"] + 1}))
    check("another root than Mozilla's", "root", lambda: onecrl(root="0" * 64))
    signer, update.SIGNER = update.SIGNER, "someone.content-signature.mozilla.org"
    check("another signer at Mozilla", "someone else", onecrl)
    update.SIGNER = signer
    check("nothing was published by any of them", None, lambda: expect(not store.names(), "it was"))
    check("the real one", None, onecrl)
    kept = published()
    check("published as Mozilla has it", None, lambda: expect(kept["changeset"] == changeset, "it isn't"))

    put(lambda i: i["changeset"].update(timestamp=changeset["timestamp"] + 60000))
    check("Mozilla's older than the published one", "older than", onecrl)
    put(lambda i: i["changeset"].update(timestamp=changeset["timestamp"] - 60000))
    check("a newer one", None, onecrl)
    check("takes its place", None, lambda: expect(published() == kept, "it didn't"))
    put(lambda i: i.update(chains=["an older signer's"] * len(i["chains"])))
    check("the same one from a signer with a new certificate", None, onecrl)
    check("takes its place too", None, lambda: expect(published() == kept, "it didn't"))
    put(lambda i: i.update(mark=1))
    check("the same one again", None, onecrl)
    check("isn't published again", None, lambda: expect("mark" in published(), "it was"))
    put(lambda i: None)

    def with_record(**record):
        return {"changeset": {"changes": changeset["changes"] + [{"id": "extra", **record}]}}

    def text(data):
        return base64.b64encode(data).decode()

    between = update.fields(update.site_chain("github.com")[1])
    check("an authority of a well-known site, by its number", "blocked: github.com",
          lambda: update.check_onecrl(with_record(issuerName=text(between[2][2]), serialNumber=text(between[0][1]))))
    check("the same, by its key", "blocked: github.com",
          lambda: update.check_onecrl(with_record(
              subject=text(between[4][2]), pubKeyHash=text(hashlib.sha256(between[5][2]).digest()))))
    check("a record of a new kind", "unknown kind", lambda: update.check_onecrl(with_record(domain="a.test")))
    check("a name that isn't one", "can't be read",
          lambda: update.check_onecrl(with_record(issuerName="YWJj", serialNumber="AQ==")))
    check("no records", "no records", lambda: update.check_onecrl({"changeset": {"changes": []}}))

    # The whole program: each list goes on when the other is refused.
    bad = tmp / "bad.json"
    bad.write_text(json.dumps({**changeset, "timestamp": changeset["timestamp"] + 1}))

    def program(*options):
        done = subprocess.run([sys.executable, update.__file__, "--reader", reader, *options],
                              capture_output=True, text=True, check=False)
        return done.returncode, done.stderr.strip()

    both = tmp / "both"
    code, said = program("--folder", str(both), "--index-url", bad.as_uri())
    check("the first list refused, OneCRL published", None, lambda: expect(
        code == 1 and [p.name for p in both.iterdir()] == [update.ONECRL], f"{code} {said}"))
    (both / update.ONECRL).write_text(json.dumps(kept))
    code, said = program("--folder", str(both), "--onecrl-url", bad.as_uri())
    check("OneCRL refused, the first list published", None, lambda: expect(
        code == 1 and "OneCRL: " in said and (both / "list.json").exists(), f"{code} {said}"))
    check("which left the OneCRL that was there", None, lambda: expect(
        json.loads((both / update.ONECRL).read_text()) == kept, "it didn't"))

    # The watch, from outside.
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(Quiet, directory=str(store.path)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address, seen = f"http://127.0.0.1:{server.server_port}/", tmp / "seen"
    seen.mkdir()

    def watch():
        update.watch_onecrl(address, seen, update.ROOT)

    file = store.path / update.ONECRL
    content = file.read_bytes()
    file.unlink()
    check("the watch: not published yet", None, watch)
    file.write_bytes(content)
    check("the watch: all right, however old", None, watch)
    put(lambda i: i["changeset"]["changes"].pop())
    check("the watch: an altered one", "signature is wrong", watch)
    file.unlink()
    check("the watch: gone again", "404", watch)
    server.shutdown()

print("all right" if not failed else f"{failed} failed")
sys.exit(bool(failed))
