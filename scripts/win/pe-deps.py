#!/usr/bin/env python3
"""The DLLs a Windows build's programs load from its own out dir (LOAF-552).

    scripts/win/pe-deps.py <out dir> [program ...]

Prints, one per line, every DLL in <out dir> that the programs (loafer.exe
and chrome.dll by default) import, directly or through one another, by
their import and delay-load tables. DLLs that aren't in the out dir --
Windows' own -- are left out. Exits 1 when a program isn't there.

GN's runtime_deps can't be trusted for these on an out dir built before the
tree last changed: it lists the DLLs the tree would build now. A component
build (Win-Dev) is hundreds of DLLs whose names move with the tree, and an
older build missing one of its own fails before it starts -- chrome.dll
doesn't load and loafer.exe exits with 7, MISSING_DATA.
"""
import os
import struct
import sys


def rva_to_off(sections, rva):
    for va, size, raw, raw_size in sections:
        if va <= rva < va + max(size, raw_size):
            return raw + rva - va
    return None


def cstr(data, off):
    end = data.index(b'\0', off)
    return data[off:end].decode('ascii', 'replace')


def imports(path):
    data = open(path, 'rb').read()
    pe = struct.unpack_from('<I', data, 0x3c)[0]
    if data[pe:pe + 4] != b'PE\0\0':
        raise ValueError('%s: not a PE file' % path)
    nsec = struct.unpack_from('<H', data, pe + 6)[0]
    opt_size = struct.unpack_from('<H', data, pe + 20)[0]
    opt = pe + 24
    magic = struct.unpack_from('<H', data, opt)[0]
    dirs = opt + (112 if magic == 0x20b else 96)
    sections = []
    sec = opt + opt_size
    for i in range(nsec):
        s = sec + 40 * i
        size, va, raw_size, raw = struct.unpack_from('<IIII', data, s + 8)
        sections.append((va, size, raw, raw_size))
    names = set()
    # Import directory (1): 20-byte descriptors, name RVA at +12.
    # Delay-load directory (13): 32-byte descriptors, name RVA at +4.
    for index, stride, name_at in ((1, 20, 12), (13, 32, 4)):
        rva, size = struct.unpack_from('<II', data, dirs + 8 * index)
        if not rva:
            continue
        off = rva_to_off(sections, rva)
        while off is not None and off + stride <= len(data):
            name_rva = struct.unpack_from('<I', data, off + name_at)[0]
            if not name_rva:
                break
            name_off = rva_to_off(sections, name_rva)
            if name_off is not None:
                names.add(cstr(data, name_off))
            off += stride
    return names


def main():
    if len(sys.argv) < 2:
        sys.exit('usage: pe-deps.py <out dir> [program ...]')
    out = sys.argv[1]
    by_lower = {f.lower(): f for f in os.listdir(out)}
    todo = sys.argv[2:] or ['loafer.exe', 'chrome.dll']
    for t in todo:
        if t.lower() not in by_lower:
            sys.exit('pe-deps: no %s in %s' % (t, out))
    seen, found = set(), set()
    while todo:
        name = by_lower[todo.pop().lower()]
        if name.lower() in seen:
            continue
        seen.add(name.lower())
        for dep in imports(os.path.join(out, name)):
            real = by_lower.get(dep.lower())
            if real and real.lower().endswith('.dll'):
                found.add(real)
                todo.append(real)
    for f in sorted(found):
        print(f)


if __name__ == '__main__':
    main()
