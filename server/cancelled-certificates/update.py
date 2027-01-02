#!/usr/bin/env python3
"""Copies Mozilla's lists of cancelled certificates, unchanged, to where
Loafer fetches them, after checking them.

  update.py --reader <program> --github <owner/repository>
  update.py --reader <program> --folder <folder>      a folder in its place
  update.py --reader <program> --watch <address>      checks what is there

What is published, all in one release ("list"):

  list.json            {"changeset": Mozilla's signed index as served,
                        "chains": [the certificates of each signature]}
  <sha256>.filter      the files the index names, byte for byte
  onecrl.json          Mozilla's other list, OneCRL, in the shape of list.json:
                       its records are the list, there are no files

The first, CRLite, is of websites' certificates; OneCRL is a small one, nearly
all of authorities in between, by which websites' certificates are signed.

A new list is published only when all of this holds; otherwise the one that
is there stays, and the program ends with exit code 1, which GitHub mails. One
list never waits for the other:

  - the index is signed by Mozilla, under the root pinned here and by the
    signer for this list, and is newer than the one published;
  - every file has the size and SHA-256 the index says, and Mozilla's own
    reader reads all of them;
  - at least one site known to have a cancelled certificate is found
    cancelled, and not one of the well-known sites is.

For OneCRL: the same signature, every record of a kind known here, and no
certificate the well-known sites send on it. It is published again, unchanged,
when Mozilla's signer has a new certificate: Loafer takes no list whose signer's
has expired, some 80 days after it was made, and the list may stay the same for
longer.

The files go up before the index that names them, and those of the index
before stay, for a Loafer in the middle of fetching it.

--watch reads the published list from outside and checks the same, and that
the first is no older than two days; OneCRL changes only every month or two, so
its age says nothing. One not published yet is no problem, one that was there
before (--work remembers) is. Exit code 1 with what is wrong, one line each; 2
when something couldn't be reached, which may be this computer's connection.

Python's standard library, openssl, and gh for --github; nothing else.
"""
import argparse
import base64
import concurrent.futures
import functools
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

INDEX = ("https://firefox.settings.services.mozilla.com/v1/buckets/security-state/"
         "collections/cert-revocations/changeset?_expected=0")
ONECRL_INDEX = INDEX.replace("cert-revocations", "onecrl")
FILES = "https://firefox-settings-attachments.cdn.mozilla.net/"
ROOT = "c8a80e9afaef4e219b6fb5d7a71d0f101223bac5001ac28f9b0d43dc59a106db"
SIGNER = "onecrl.content-signature.mozilla.org"  # Of both lists.
ONECRL = "onecrl.json"
STALE_HOURS = 48

# Kept online by their makers with a cancelled certificate, to test with. One
# found is enough: now and then one of them expires and isn't renewed at once.
CANCELLED = """
revoked.badssl.com
digicert-tls-ecc-p384-root-g5-revoked.chain-demos.digicert.com
digicert-tls-rsa4096-root-g5-revoked.chain-demos.digicert.com
""".split()

# Sites that would be missed at once, by different issuers.
WELL_KNOWN = """
github.com www.wikipedia.org www.mozilla.org www.debian.org archlinux.org
www.bbc.co.uk www.nytimes.com www.lemonde.fr www.paypal.com www.apple.com
www.microsoft.com www.amazon.com www.netflix.com www.spotify.com
www.reddit.com duckduckgo.com www.cloudflare.com www.ebay.com www.booking.com
www.stackoverflow.com www.europa.eu proton.me www.dropbox.com www.ikea.com
""".split()


class Wrong(Exception):
    """The list isn't to be trusted, or can't be had: nothing is published."""


class Unreachable(Wrong):
    """The same, but it may be the connection here."""


class Missing(Wrong):
    """There is nothing at that address."""


def get(url, tries=3):
    for attempt in range(tries):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "list-copy"})
            with urllib.request.urlopen(request, timeout=60) as answer:
                return answer.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise Missing(f"{url}: {e}") from e
            if attempt == tries - 1:
                raise Wrong(f"{url}: {e}") from e
        except OSError as e:
            if attempt == tries - 1:
                raise Unreachable(f"{url}: {e}") from e
        time.sleep(2 * (attempt + 1))


def run(*command, data=None):
    return subprocess.run(command, input=data, capture_output=True, check=False)


# --- Mozilla's signature --------------------------------------------------------

def signed_text(changeset):
    body = {"data": sorted(changeset["changes"], key=lambda r: r["id"]),
            "last_modified": str(changeset["timestamp"])}
    return b"Content-Signature:\0" + json.dumps(
        body, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def der_signature(raw):
    def integer(part):
        n = int.from_bytes(part, "big")
        b = n.to_bytes(n.bit_length() // 8 + 1, "big")
        return b"\x02" + bytes([len(b)]) + b
    both = integer(raw[:48]) + integer(raw[48:])
    return b"\x30" + bytes([len(both)]) + both


def signature_problem(changeset, entry, chain, root):
    raw = base64.urlsafe_b64decode(entry["signature"] + "==")
    certs = re.findall(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", chain, re.S)
    if len(raw) != 96 or len(certs) < 2:
        return "a signature or its certificates aren't as expected"
    if hashlib.sha256(base64.b64decode("".join(certs[-1].splitlines()[1:-1]))).hexdigest() != root:
        return "the signature doesn't lead to Mozilla's root"
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        for name, content in (("leaf", certs[0]), ("rest", "\n".join(certs[1:-1])), ("root", certs[-1])):
            (tmp / name).write_text(content + "\n")
        (tmp / "text").write_bytes(signed_text(changeset))
        (tmp / "signature").write_bytes(der_signature(raw))
        checked = run("openssl", "verify", "-purpose", "any", "-CAfile", str(tmp / "root"),
                      "-untrusted", str(tmp / "rest"), str(tmp / "leaf"))
        if checked.returncode:
            return "the signer's certificate isn't valid: " + checked.stderr.decode().strip()[-200:]
        names = run("openssl", "x509", "-in", str(tmp / "leaf"), "-noout", "-ext", "subjectAltName")
        if f"DNS:{SIGNER}" not in re.split(r"[,\s]+", names.stdout.decode()):
            return "signed by someone else at Mozilla"
        (tmp / "key").write_bytes(run("openssl", "x509", "-in", str(tmp / "leaf"), "-noout", "-pubkey").stdout)
        if run("openssl", "dgst", "-sha384", "-verify", str(tmp / "key"), "-signature",
               str(tmp / "signature"), str(tmp / "text")).returncode:
            return "the signature is wrong"
    return None


def fetch_index(url):
    changeset = json.loads(get(url))
    return {"changeset": changeset,
            "chains": [get(s["x5u"]).decode() for s in changeset["metadata"]["signatures"]]}


def check_signature(index, root):
    changeset = index["changeset"]
    problems = []
    for entry, chain in zip(changeset["metadata"]["signatures"], index["chains"]):
        problem = signature_problem(changeset, entry, chain, root)
        if not problem:
            return
        problems.append(problem)
    raise Wrong("Mozilla's signature: " + ("; ".join(problems) or "there is none"))


def files_of(index):
    """The files of Firefox's "default" list: hash -> (size, location)."""
    files, full = {}, False
    for record in index["changeset"]["changes"]:
        if record.get("channel") != "default":
            continue
        file = record["attachment"]
        if not re.fullmatch(r"[0-9a-f]{64}", file["hash"]):
            raise Wrong("a file's hash isn't one")
        files[file["hash"]] = (file["size"], file["location"])
        full |= record["incremental"] is False
    if not full:
        raise Wrong("there is no full list")
    return files


# --- Certificates ---------------------------------------------------------------

def der(data, at=0):
    """One DER element: its tag, contents, and where the next one starts."""
    tag, length, at = data[at], data[at + 1], at + 2
    if length & 0x80:
        count = length & 0x7f
        length, at = int.from_bytes(data[at:at + count], "big"), at + count
    return tag, data[at:at + length], at + length


def children(data):
    at, out = 0, []
    while at < len(data):
        start = at
        tag, content, at = der(data, at)
        out.append((tag, content, data[start:at]))
    return out


def fields(cert):
    """A certificate's own: serial, algorithm, issuer, dates, subject, key, ..."""
    parts = children(children(der(cert)[1])[0][1])
    return parts[1:] if parts[0][0] == 0xa0 else parts


SCT_LIST = bytes.fromhex("2b06010401d679020402")


def question(leaf, issuer):
    """The line the reader takes for `leaf`, issued by `issuer` (both DER)."""
    ours = fields(leaf)
    words = [hashlib.sha256(fields(issuer)[5][2]).hexdigest(), ours[0][1].hex()]
    for tag, content, _ in ours:
        if tag != 0xa3:
            continue
        for _, extension, _ in children(der(content)[1]):
            parts = children(extension)
            if parts[0][1] != SCT_LIST:
                continue
            stamps, at = der(parts[-1][1])[1][2:], 0
            while at < len(stamps):
                size = int.from_bytes(stamps[at:at + 2], "big")
                stamp = stamps[at + 2:at + 2 + size]
                words.append(f"{stamp[1:33].hex()}:{int.from_bytes(stamp[33:41], 'big')}")
                at += 2 + size
    return " ".join(words)


@functools.cache
def site_chain(host):
    """The certificates a site sends (DER), its own first; none if it can't be had."""
    try:
        shown = subprocess.run(
            ["openssl", "s_client", "-connect", host + ":443", "-servername", host, "-showcerts"],
            input=b"", capture_output=True, timeout=20, check=False).stdout.decode("latin-1")
        return [base64.b64decode(c) for c in re.findall(
            r"-----BEGIN CERTIFICATE-----(.+?)-----END CERTIFICATE-----", shown, re.S)]
    except (subprocess.TimeoutExpired, ValueError):
        return []


def ask_site(host):
    """The question for a site's certificate, or None if it can't be had."""
    try:
        certs = site_chain(host)
        return question(certs[0], certs[1])
    except (IndexError, ValueError):
        return None


def check_list(reader, paths):
    """Mozilla's reader reads every file, and the known sites come out right."""
    hosts = CANCELLED + WELL_KNOWN
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        asked = {h: q for h, q in zip(hosts, pool.map(ask_site, hosts)) if q}
    result = run(reader, *map(str, paths), data=("\n".join(asked.values()) + "\n").encode())
    if result.returncode:
        raise Wrong("Mozilla's reader can't read the list, has its format changed? "
                    + result.stderr.decode().strip()[-300:])
    said = dict(zip(asked, result.stdout.decode().split()))
    for host in hosts:
        print(f"  {said.get(host, 'not reached'):12} {host}")
    wrong = [h for h in WELL_KNOWN if said.get(h) == "cancelled"]
    if wrong:
        raise Wrong("well-known sites would be blocked: " + ", ".join(wrong))
    if sum(h in said for h in WELL_KNOWN) < len(WELL_KNOWN) // 2:
        raise Unreachable("too few of the well-known sites could be reached to tell")
    if not any(said.get(h) == "cancelled" for h in CANCELLED):
        raise Wrong("not one site known to be cancelled is found cancelled")


# --- OneCRL ---------------------------------------------------------------------

def onecrl_records(index):
    """What it names: {(issuer, serial number)} and {(subject, SHA-256 of the key)}."""
    serials, keys = set(), set()
    for record in index["changeset"]["changes"]:
        # As in Firefox, "enabled" isn't asked: most records say false, from
        # when it meant something else, and Firefox refuses those all the same.
        if record.get("issuerName") and record.get("serialNumber"):
            name, what, into = record["issuerName"], record["serialNumber"], serials
        elif record.get("subject") and record.get("pubKeyHash"):
            name, what, into = record["subject"], record["pubKeyHash"], keys
        else:
            raise Wrong("a record of an unknown kind, has the format changed? " + record["id"])
        name, what = base64.b64decode(name, validate=True), base64.b64decode(what, validate=True)
        if name[:1] != b"\x30" or der(name)[2] != len(name) or (into is keys and len(what) != 32):
            raise Wrong("a record that can't be read: " + record["id"])
        into.add((name, what))
    if not serials:
        raise Wrong("there are no records")
    return serials, keys


def check_onecrl(index):
    """Its records can be read, and the well-known sites aren't on it."""
    serials, keys = onecrl_records(index)

    def listed(cert):
        ours = fields(cert)
        return ((ours[2][2], ours[0][1]) in serials
                or (ours[4][2], hashlib.sha256(ours[5][2]).digest()) in keys)
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        chains = {h: c for h, c in zip(WELL_KNOWN, pool.map(site_chain, WELL_KNOWN)) if c}
    wrong = [h for h, chain in chains.items() if any(map(listed, chain))]
    if wrong:
        raise Wrong("well-known sites would be blocked: " + ", ".join(wrong))
    if len(chains) < len(WELL_KNOWN) // 2:
        raise Unreachable("too few of the well-known sites could be reached to tell")
    return len(serials) + len(keys)


# --- Where it is published ------------------------------------------------------

class Folder:
    def __init__(self, path):
        self.path = pathlib.Path(path)
        self.path.mkdir(parents=True, exist_ok=True)

    def names(self):
        return {p.name for p in self.path.iterdir()}

    def read(self, name):
        path = self.path / name
        return path.read_bytes() if path.exists() else None

    def write(self, paths):
        for path in paths:
            (self.path / path.name).write_bytes(path.read_bytes())

    def delete(self, name):
        (self.path / name).unlink()


class GitHub:
    TAG = "list"

    def __init__(self, repository):
        self.repository = repository
        if run("gh", "release", "view", self.TAG, "-R", repository).returncode:
            self.gh("release", "create", self.TAG, "-R", repository, "--title", "The list",
                    "--notes", "Mozilla's lists of cancelled certificates, as Loafer fetches them. "
                    "The files are replaced here about twice a day.")

    def gh(self, *command):
        result = run("gh", *command)
        if result.returncode:
            raise Wrong("GitHub: " + result.stderr.decode().strip()[-300:])
        return result.stdout

    def names(self):
        assets = json.loads(self.gh("release", "view", self.TAG, "-R", self.repository, "--json", "assets"))
        return {a["name"] for a in assets["assets"]}

    def read(self, name):
        if name not in self.names():
            return None
        return self.gh("release", "download", self.TAG, "-R", self.repository, "-p", name, "-O", "-")

    def write(self, paths):
        self.gh("release", "upload", self.TAG, "-R", self.repository, "--clobber", *map(str, paths))

    def delete(self, name):
        self.gh("release", "delete-asset", self.TAG, name, "-R", self.repository, "-y")


# --- The two uses ---------------------------------------------------------------

def fetch_files(files, into, address):
    """Each file of the list into `into`, checked; those there are kept."""
    def fetch(item):
        name, (size, location) = item
        path = into / f"{name}.filter"
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == name:
            return path
        content = get(address(name, location))
        if len(content) != size or hashlib.sha256(content).hexdigest() != name:
            raise Wrong(f"a file isn't the one Mozilla signed: {name}")
        path.write_bytes(content)
        return path
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        return list(pool.map(fetch, files.items()))


def publish(store, reader, work, index_url, files_url, root):
    index = fetch_index(index_url)
    changeset = index["changeset"]
    check_signature(index, root)
    files = files_of(index)

    kept = store.read("list.json")
    before = json.loads(kept) if kept else None
    if before and changeset["timestamp"] == before["changeset"]["timestamp"]:
        print("The published list is the newest.")
        return False
    if before and changeset["timestamp"] < before["changeset"]["timestamp"]:
        raise Wrong("Mozilla's list is older than the one published")

    paths = fetch_files(files, work, lambda _, location: files_url + location)
    check_list(reader, paths)

    there = store.names()
    new = [p for p in paths if p.name not in there]
    if new:
        store.write(new)
    path = work / "list.json"
    path.write_text(json.dumps(index))
    store.write([path])
    wanted = {"list.json", ONECRL} | {f"{h}.filter" for h in files}
    if before:
        wanted |= {f"{h}.filter" for h in files_of(before)}
    for name in sorted(there - wanted):
        store.delete(name)
    size = sum(s for s, _ in files.values())
    print(f"Published: {len(files)} files, {size / 1e6:.1f} MB, {len(new)} of them new.")
    return True


def publish_onecrl(store, work, index_url, root):
    index = fetch_index(index_url)
    check_signature(index, root)
    kept = store.read(ONECRL)
    if kept:
        before = json.loads(kept)
        new, old = index["changeset"]["timestamp"], before["changeset"]["timestamp"]
        if new < old:
            raise Wrong("Mozilla's list is older than the one published")
        if new == old and index["chains"] == before["chains"]:
            print("OneCRL: the published list is the newest.")
            return False
    count = check_onecrl(index)
    path = work / ONECRL
    path.write_text(json.dumps(index))
    store.write([path])
    print(f"OneCRL: published, {count} certificates.")
    return True


def watch(address, reader, work, root):
    problems, unreachable = [], None
    address = address.rstrip("/") + "/"
    index = json.loads(get(address + "list.json"))
    hours = (time.time() - index["changeset"]["timestamp"] / 1000) / 3600
    if hours > STALE_HOURS:
        problems.append(f"no new list for {hours / 24:.0f} days")
    try:
        check_signature(index, root)
        files = files_of(index)
        for path in work.glob("*.filter"):
            if path.stem not in files:
                path.unlink()
        check_list(reader, fetch_files(files, work, lambda name, _: f"{address}{name}.filter"))
    except Unreachable as e:
        unreachable = e
    except Wrong as e:
        problems.append(str(e))
    if problems:
        raise Wrong("\n".join(problems))
    if unreachable:
        raise unreachable
    print(f"All right: {len(files)} files, the newest {hours:.0f} hours old.")


def watch_onecrl(address, work, root):
    seen = work / ONECRL
    try:
        published = get(address.rstrip("/") + "/" + ONECRL)
    except Missing:
        if seen.exists():
            raise
        print("OneCRL: not published yet.")
        return
    index = json.loads(published)
    check_signature(index, root)
    count = check_onecrl(index)
    seen.write_bytes(published)
    print(f"OneCRL: all right, {count} certificates.")


def problem_of(do, *args):
    """What went wrong with one list, so that the other still gets its turn."""
    try:
        do(*args)
    except Wrong as e:
        return e
    except (AttributeError, IndexError, KeyError, TypeError, ValueError) as e:
        return Wrong(f"the index isn't as expected ({e!r})")
    return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reader", required=True)
    where = parser.add_mutually_exclusive_group(required=True)
    where.add_argument("--github")
    where.add_argument("--folder")
    where.add_argument("--watch")
    parser.add_argument("--work", help="a folder to keep downloads in between runs")
    # For trying it out with an index and files of one's own.
    parser.add_argument("--index-url", default=INDEX)
    parser.add_argument("--onecrl-url", default=ONECRL_INDEX)
    parser.add_argument("--files-url", default=FILES)
    parser.add_argument("--root", default=ROOT)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        work = pathlib.Path(args.work or tmp)
        work.mkdir(parents=True, exist_ok=True)
        if args.watch:
            first = problem_of(watch, args.watch, args.reader, work, args.root)
            second = problem_of(watch_onecrl, args.watch, work, args.root)
        else:
            try:
                store = GitHub(args.github) if args.github else Folder(args.folder)
            except Wrong as e:
                sys.exit(f"Not all right: {e}")
            first = problem_of(publish, store, args.reader, work, args.index_url, args.files_url, args.root)
            second = problem_of(publish_onecrl, store, work, args.onecrl_url, args.root)
    problems = [(e, name) for e, name in ((first, ""), (second, "OneCRL: ")) if e]
    if problems:
        # What is wrong before what couldn't be reached.
        problems.sort(key=lambda p: isinstance(p[0], Unreachable))
        print("Not all right: " + "\n".join(f"{name}{e}" for e, name in problems), file=sys.stderr)
        sys.exit(2 if isinstance(problems[0][0], Unreachable) else 1)


if __name__ == "__main__":
    main()
