#!/usr/bin/env python3
"""Files that sync.sh rewrites with the same bytes keep their time (LOAF-423).

sync.sh puts the Chromium tree back to upstream's state and applies every
patch again. A patched file that comes out as it was has still been written,
so its modification time is new, and the build recompiles what includes it.
url/url_constants.h alone, one line of ungoogled's, is in some 3,000 objects.

    keep-times.py record  <tree> <file>   before the tree is reset
    keep-times.py restore <tree> <file>   once the patches are in

`record` notes the size, the SHA-256 and the time of each file Loafer changes
in the tree. `restore` puts the old time back on each whose bytes are the
same, and leaves every other file alone, so the build sees each real change.

Both belong to one run of sync.sh, with no build in between. Never keep a
record for a later run: a file that went A, B (built), A would get A's old
time, older than what was built from B, and the build would miss it.
"""
import hashlib
import json
import os
import re
import stat
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def candidates(tree):
    """What a sync may write again: every tracked file that differs from
    upstream, and every file a patch names, which adds those in Chromium's
    dependencies and those a patch creates."""
    out = subprocess.run(
        ['git', '-C', tree, 'diff', 'HEAD', '--name-only', '-z', '--ignore-submodules=all'],
        check=True, capture_output=True).stdout
    names = {os.fsdecode(n) for n in out.split(b'\0') if n}
    target = re.compile(rb'^\+\+\+ b/([^\t\r\n]+)', re.M)
    for top, _, files in os.walk(os.path.join(REPO, 'patches')):
        for f in files:
            if f.endswith('.patch'):
                with open(os.path.join(top, f), 'rb') as p:
                    names.update(os.fsdecode(n) for n in target.findall(p.read()))
    return names


def look(path):
    """[size, SHA-256, time in ns], or None for anything but a plain file."""
    try:
        s = os.lstat(path)
        if not stat.S_ISREG(s.st_mode):
            return None
        with open(path, 'rb') as f:
            return [s.st_size, hashlib.sha256(f.read()).hexdigest(), s.st_mtime_ns]
    except OSError:
        return None


def record(tree, file):
    seen = {n: v for n in candidates(tree) if (v := look(os.path.join(tree, n)))}
    with open(file, 'w') as f:
        json.dump(seen, f)
    print(f'>> noted the times of {len(seen)} files Loafer changes')


def restore(tree, file):
    with open(file) as f:
        seen = json.load(f)
    kept = changed = 0
    for name, (size, digest, mtime) in seen.items():
        path = os.path.join(tree, name)
        now = look(path)
        if not now or now[:2] != [size, digest]:
            changed += 1
        elif now[2] != mtime:
            os.utime(path, ns=(os.lstat(path).st_atime_ns, mtime))
            kept += 1
    print(f'>> {kept} files came out the same and kept their time, {changed} changed or gone')


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] not in ('record', 'restore'):
        sys.exit(__doc__)
    {'record': record, 'restore': restore}[sys.argv[1]](sys.argv[2], sys.argv[3])
