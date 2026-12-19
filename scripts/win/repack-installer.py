#!/usr/bin/env python3
"""Packs a Windows out dir's installer again from its files as they are now
(LOAF-522): once scripts/win/sign.sh has signed them, so mini_installer.exe
carries the signed files and not the copies it packed when it was built.

  scripts/win/repack-installer.py <out dir> <file> ...
  scripts/win/repack-installer.py --check <out dir> <file> ...

<file> ...: the out dir's files that were signed, relative to it.

Three of the build's own steps, as the out dir's build.ninja has them, and
nothing else: the archive (chrome.7z, chrome.packed.7z, setup.ex_), the
resource file that holds it, and mini_installer.exe's link. Running the
build for it instead would rebuild whatever changed since, and a relinked
DLL is an unsigned one.

The archive keeps the version it was built with. create_installer_archive.py
reads the version from the tree, which the next build of any out dir
rewrites -- a Dev build while a Release waits for its ✅ -- so here it's
given the version folder of the archive it replaces.

Checked after (and alone with --check): the archive holds the same files at
the same paths as the one it replaces, each with the same contents but the
signed ones, which are now the out dir's. Exits 0 when all is well, 1
naming each problem.
"""
import hashlib
import json
import os
import re
import shlex
import subprocess
import sys
import zlib

INSTALLER = "mini_installer.exe"
ARCHIVE = "chrome.7z"
RES = "obj/chrome/installer/mini_installer/mini_installer/packed_files.res"


def src_of(out):
    return os.path.dirname(os.path.dirname(out))


def listing(src, archive):
    """{path: (size, crc)} of the archive's files, as 7za lists them."""
    seven = os.path.join(src, "third_party", "lzma_sdk", "bin", "host_platform", "7za")
    text = subprocess.run([seven, "l", "-slt", archive], check=True,
                          capture_output=True, text=True).stdout
    files = {}
    for block in text.split("\n\n"):
        f = dict(l.split(" = ", 1) for l in block.splitlines() if " = " in l)
        if "Path" in f and "CRC" in f and not f.get("Attributes", "").startswith("D"):
            files[f["Path"].replace("\\", "/")] = (int(f["Size"]), f["CRC"].upper())
    return files


def version_of(files):
    """The version folder: Chrome-bin/<a.b.c.d>/..., the only one."""
    found = {p.split("/")[1] for p in files
             if re.fullmatch(r"Chrome-bin/\d+\.\d+\.\d+\.\d+/.+", p)}
    if len(found) != 1:
        sys.exit("repack-installer: %d version folders in the archive (%s)"
                 % (len(found), ", ".join(sorted(found))))
    return found.pop()


def crc(path):
    c = 0
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            c = zlib.crc32(block, c)
    return "%08X" % c


def in_out_dir(path, version, signed):
    """The signed out-dir file an archive path was packed from, if any:
    Chrome-bin/loafer.exe and Chrome-bin/<ver>/chrome.dll by their path,
    Chrome-bin/<ver>/Installer/setup.exe by its name."""
    rel = re.sub(r"^Chrome-bin/(%s/)?" % re.escape(version), "", path)
    lower = {s.lower(): s for s in signed}
    if rel.lower() in lower:
        return lower[rel.lower()]
    by_name = [s for s in signed if os.path.basename(s).lower() == os.path.basename(rel).lower()]
    return by_name[0] if len(by_name) == 1 else None


def compare(out, before, after, version, signed):
    problems = []
    for p in sorted(set(before) - set(after)):
        problems.append("%s is no longer in the archive" % p)
    for p in sorted(set(after) - set(before)):
        problems.append("%s is new in the archive" % p)
    used = set()
    for p in sorted(set(before) & set(after)):
        s = in_out_dir(p, version, signed)
        if s:
            used.add(s)
            want = (os.path.getsize(os.path.join(out, s)), crc(os.path.join(out, s)))
            if after[p] != want:
                problems.append("%s isn't the signed %s" % (p, s))
        elif after[p] != before[p]:
            problems.append("%s changed, and it wasn't signed" % p)
    for s in sorted(set(signed) - used):
        if s == "setup.exe":
            # Packed beside the archive, as setup.ex_, a cabinet.
            if packed_setup(out) != digest(os.path.join(out, s)):
                problems.append("setup.ex_ doesn't hold the signed setup.exe")
            continue
        problems.append("the signed %s isn't in the archive" % s)
    return problems


def digest(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def packed_setup(out):
    seven = os.path.join(src_of(out), "third_party", "lzma_sdk", "bin", "host_platform", "7za")
    data = subprocess.run([seven, "e", "-so", os.path.join(out, "setup.ex_")],
                          capture_output=True, check=True).stdout
    return hashlib.sha256(data).hexdigest()


def command(src, out, target):
    """The command that makes |target|, as the build would run it."""
    ninja = os.path.join(src, "third_party", "ninja", "ninja")
    return subprocess.run([ninja, "-C", out, "-t", "commands", "-s", target], check=True,
                          capture_output=True, text=True).stdout.strip()


def link_rsp(src, out, cmd):
    """The link's response file, which the build writes and deletes: its
    contents from the build's compilation database, expanded."""
    ninja = os.path.join(src, "third_party", "ninja", "ninja")
    db = json.loads(subprocess.run([ninja, "-C", out, "-t", "compdb", "-x", "link"], check=True,
                                   capture_output=True, text=True).stdout)
    full = [e["command"] for e in db if e["output"] in (INSTALLER, "./" + INSTALLER)]
    at = '"@./%s.rsp"' % INSTALLER
    i = cmd.find(at)
    if len(full) != 1 or i < 0 or not full[0].startswith(cmd[:i] + '"') or not full[0].endswith('"'):
        sys.exit("repack-installer: couldn't find %s's link response file in the build" % INSTALLER)
    return full[0][i + 1:-1]


def toolchain(src):
    """The link needs Windows' libraries from a case-insensitive mount of the
    packaged toolchain (ciopfs), which the build makes and a reboot ends.
    Made again as the tree's own sync hook makes it (config.sh's settings
    name the package); --force is only "on a non-Windows host"."""
    vs = os.path.join(src, "third_party", "depot_tools", "win_toolchain", "vs_files")
    if not os.path.ismount(vs):
        print(">> the Windows toolchain's mount")
        subprocess.run([sys.executable, "build/vs_toolchain.py", "update", "--force"],
                       cwd=src, check=True)


def repack(src, out, version):
    toolchain(src)
    # The archive, with create_installer_archive.py's version the archive's.
    args = shlex.split(command(src, out, "chrome.packed.7z"))
    script = next((a for a in args if a.endswith("create_installer_archive.py")), None)
    if not script:
        sys.exit("repack-installer: the build's archive step isn't create_installer_archive.py")
    rest = args[args.index(script) + 1:]
    # As the script's own __main__ runs it: main() reads the options from
    # the module too.
    wrapper = ("import importlib.util, sys\n"
               "script, version = sys.argv[1], sys.argv[2]\n"
               "spec = importlib.util.spec_from_file_location('create_installer_archive', script)\n"
               "m = importlib.util.module_from_spec(spec)\n"
               "spec.loader.exec_module(m)\n"
               "m.BuildVersion = lambda: version\n"
               "sys.argv = [script] + sys.argv[3:]\n"
               "m.options = m._ParseOptions()\n"
               "sys.exit(m.main(m.options))\n")
    print(">> the archive, %s" % version)
    subprocess.run([args[0], "-c", wrapper, script, version] + rest, cwd=out, check=True)
    print(">> its resource file")
    subprocess.run(command(src, out, RES), shell=True, cwd=out, check=True)
    print(">> %s" % INSTALLER)
    cmd = command(src, out, INSTALLER)
    rsp = os.path.join(out, INSTALLER + ".rsp")
    with open(rsp, "w") as f:
        f.write(link_rsp(src, out, cmd))
    try:
        subprocess.run(cmd, shell=True, cwd=out, check=True)
    finally:
        os.remove(rsp)


def main():
    argv = sys.argv[1:]
    check_only = argv[:1] == ["--check"]
    if check_only:
        argv = argv[1:]
    if not argv:
        sys.exit(__doc__)
    out, signed = os.path.abspath(argv[0]), argv[1:]
    src = src_of(out)
    archive = os.path.join(out, ARCHIVE)
    before = listing(src, archive)
    version = version_of(before)
    if not check_only:
        installer = os.path.join(out, INSTALLER)
        built = os.path.getmtime(installer)
        repack(src, out, version)
        if os.path.getmtime(installer) <= built:
            sys.exit("repack-installer: %s wasn't linked again" % INSTALLER)
    after = listing(src, archive)
    problems = compare(out, before, after, version, signed)
    if check_only:
        # Alone, there's no archive from before: each file but the signed
        # ones is taken as it is.
        problems = [p for p in problems if "wasn't signed" not in p]
    for p in problems:
        print("repack-installer: " + p)
    if problems:
        sys.exit(1)
    print("repack-installer: %d files in the archive, the %d signed ones the out dir's"
          % (len(after), len(signed)))


if __name__ == "__main__":
    main()
