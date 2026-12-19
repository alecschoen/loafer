#!/usr/bin/env python3
"""The version assembly a Windows loafer.exe needs beside it (LOAF-552).

    scripts/win/exe-manifest.py <out dir>

Prints the file name, <a.b.c.d>.manifest, read from loafer.exe's own
embedded manifest, and exits 0 only when that file is in the out dir.
Windows won't start loafer.exe without it ("side-by-side configuration is
incorrect"). GN's runtime_deps can't be trusted for it: it names the
manifest of the version the tree has now, which an out dir built at an
earlier version doesn't have, so a list made from it quietly lost the one
file the program can't start without.
"""
import os
import re
import sys


def main():
    if len(sys.argv) != 2:
        sys.exit('usage: exe-manifest.py <out dir>')
    out = sys.argv[1]
    exe = os.path.join(out, 'loafer.exe')
    data = open(exe, 'rb').read()
    found = set(m.decode() for m in re.findall(
        rb'<assemblyIdentity[^>]*\bname="(\d+\.\d+\.\d+\.\d+)"', data))
    if len(found) != 1:
        sys.exit('exe-manifest: loafer.exe names %d version assemblies, not one' % len(found))
    name = found.pop() + '.manifest'
    if not os.path.isfile(os.path.join(out, name)):
        sys.exit('exe-manifest: loafer.exe needs %s, not in %s' % (name, out))
    print(name)


if __name__ == '__main__':
    main()
