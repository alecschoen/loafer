#!/usr/bin/env python3
"""Print only the per-file sections of a patch that touch the given paths.

filterdiff without patchutils. Handles both git-style patches (sections start
at "diff --git") and plain unified diffs as shipped by ungoogled-chromium
(sections start at a "--- x" line immediately followed by "+++ y").

  filter-patch.py <patch> <tree-relative path>...
"""
import re
import sys


def sections(lines):
    """Yield (path, [lines]) for each per-file section."""
    starts = []
    for i, line in enumerate(lines):
        if line.startswith("diff --git "):
            starts.append(i)
        elif line.startswith("--- ") and i + 1 < len(lines) and lines[i + 1].startswith("+++ "):
            # Plain unified diff header, unless it belongs to a git section
            # that already started right above it.
            if not (starts and all(l.startswith(("diff --git", "index ", "old mode", "new mode",
                                                   "similarity", "rename ", "deleted file", "new file"))
                                   for l in lines[starts[-1]:i])):
                starts.append(i)
    starts.append(len(lines))
    for a, b in zip(starts, starts[1:]):
        chunk = lines[a:b]
        path = None
        for l in chunk:
            m = re.match(r"^\+\+\+ (?:b/)?(\S+)", l)
            if m and m.group(1) != "/dev/null":
                path = m.group(1)
                break
        yield path, chunk


def main():
    if len(sys.argv) < 3:
        sys.exit("usage: filter-patch.py <patch> <path>...")
    wanted = set(sys.argv[2:])
    with open(sys.argv[1], encoding="utf-8", errors="surrogateescape") as f:
        lines = f.read().splitlines(keepends=True)
    out = []
    for path, chunk in sections(lines):
        if path in wanted:
            out.extend(chunk)
    sys.stdout.buffer.write("".join(out).encode("utf-8", errors="surrogateescape"))


if __name__ == "__main__":
    main()
