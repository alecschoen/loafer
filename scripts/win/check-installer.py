#!/usr/bin/env python3
"""Checks a Windows out dir's installer archive (LOAF-495).

  scripts/win/check-installer.py <out dir>

Run by scripts/build.sh after it builds mini_installer. setup installs only
what chrome.release lists, not the build's runtime deps as the zip did, so
a file Loafer reads at runtime can be built and still never reach an
installed Loafer -- LOAF-486's empty ad blocker again, through the
installer. Two things are checked:

  every runtime file   each of //chrome:chrome's runtime deps (and the
                       blocker's lists) is in chrome.7z, at the top for
                       loafer.exe and chrome_proxy.exe, in the version
                       folder for the rest -- or in LEFT_OUT below, with
                       the reason. Windows' names don't care for case:
                       the archive says Locales\\ where the out dir says
                       locales/.
  the version          the archive's version folder is Loafer's version
                       (chrome/LOAFER_VERSION); its assembly manifest is
                       the only one packed, names itself by that version,
                       and loafer.exe's own manifest asks for that name.
                       loafer.exe finds the folder by them: a mismatch is
                       "side-by-side configuration is incorrect" at
                       launch, and nothing starts (0.8.68's first
                       installer).

Exits 0 when all is well, 1 naming each problem.
"""
import os
import re
import subprocess
import sys

# Runtime deps the installer leaves out on purpose.
LEFT_OUT = {
    "elevation_service.exe": "system-level installs only",
    "elevated_tracing_service.exe": "system-level installs only",
    "angledata/vkicd_mock_icd.json": "ANGLE's Vulkan mock, for tests",
    "angledata/vklayer_khronos_validation.json": "Vulkan validation, for tests",
    "vkicd_mock_icd.dll": "ANGLE's Vulkan mock, for tests",
    "vklayer_khronos_validation.dll": "Vulkan validation, for tests",
    # use_static_angle: ANGLE is linked into chrome.dll, and the archive
    # script skips these two by design.
    "libegl.dll": "ANGLE, linked into chrome.dll (use_static_angle)",
    "libglesv2.dll": "ANGLE, linked into chrome.dll (use_static_angle)",
    # The debugging tools' copies; upstream's list ships none of them.
    "dbgcore.dll": "debugging tools",
    "dbghelp.dll": "debugging tools",
    "msdia140.dll": "debugging tools",
    "initialexe/loafer.exe": "a build step's copy",
    "resources/accessibility/reading_mode_gdocs_helper_manifest.json":
        "Google Docs integration; upstream's list leaves it out too",
}
TOP_LEVEL = {"loafer.exe", "chrome_proxy.exe"}


def fail(problems):
    for p in problems:
        print("check-installer: " + p)
    sys.exit(1)


def main():
    out = os.path.abspath(sys.argv[1])
    src = os.path.dirname(os.path.dirname(out))
    seven = os.path.join(src, "third_party", "lzma_sdk", "bin", "host_platform", "7za")
    archive = os.path.join(out, "chrome.7z")
    problems = []

    fields = dict(l.split("=", 1) for l in
                  open(os.path.join(src, "chrome", "LOAFER_VERSION")).read().split())
    version = "%s.%s.%s.%s" % (fields["MAJOR"], fields["MINOR"],
                               fields["BUILD"], fields["PATCH"])

    listing = subprocess.run([seven, "l", "-slt", archive], check=True,
                             capture_output=True, text=True).stdout
    paths = [l[len("Path = "):].replace("\\", "/") for l in listing.splitlines()
             if l.startswith("Path = ")][1:]  # the first is the archive itself
    packed = set()
    folders = set()
    for p in paths:
        parts = p.split("/")
        if parts[0] != "Chrome-bin" or len(parts) < 2:
            continue
        if len(parts) == 2:
            packed.add(parts[1].lower())
            continue
        if re.fullmatch(r"\d+\.\d+\.\d+\.\d+", parts[1]):
            folders.add(parts[1])
        packed.add("/".join(parts[2:]).lower())

    # The version.
    if folders != {version}:
        problems.append("version folders %s, not %s" % (sorted(folders) or "none", version))
    manifests = sorted(p for p in packed if re.fullmatch(r"\d+\.\d+\.\d+\.\d+\.manifest", p))
    if manifests != [version + ".manifest"]:
        problems.append("version manifests packed: %s, not %s.manifest" % (manifests, version))
    else:
        text = subprocess.run(
            [seven, "e", "-so", archive, "Chrome-bin/%s/%s.manifest" % (version, version)],
            check=True, capture_output=True, text=True).stdout
        names = set(re.findall(r"""(?:name|version)=['"]([\d.]+)['"]""", text))
        if names != {version}:
            problems.append("%s.manifest names itself %s" % (version, sorted(names)))
    exe = open(os.path.join(out, "loafer.exe"), "rb").read()
    wants = set(re.findall(rb"""assemblyIdentity type=["']win32["'] name=["'](\d+\.\d+\.\d+\.\d+)["']""", exe))
    if wants != {version.encode()}:
        problems.append("loafer.exe asks for assembly %s, not %s"
                        % (sorted(w.decode() for w in wants), version))

    # Every runtime file.
    deps = subprocess.run(["gn", "desc", out, "//chrome:chrome", "runtime_deps"],
                          cwd=src, check=True, capture_output=True, text=True,
                          env=dict(os.environ, PATH=os.path.expanduser("~/depot_tools")
                                   + os.pathsep + os.environ["PATH"])).stdout
    wanted = set()
    for d in deps.split():
        d = d[2:] if d.startswith("./") else d
        if d.endswith(".pdb") or d.startswith(("gen/", "pyproto/")):
            continue
        if not os.path.isfile(os.path.join(out, d)):
            continue
        wanted.add(d.lower())
    for root, _, files in os.walk(os.path.join(out, "loafer_adblock")):
        for f in files:
            wanted.add(os.path.relpath(os.path.join(root, f), out).lower())
    if "loafer_adblock/easylist.txt" not in wanted:
        problems.append("no loafer_adblock/easylist.txt in the out dir")
    wanted = {w for w in wanted if not re.fullmatch(r"\d+\.\d+\.\d+\.\d+\.manifest", w)}
    missing = sorted(w for w in wanted if w not in packed and w not in LEFT_OUT)
    for m in missing:
        problems.append("not in the installer: %s" % m)
    for t in TOP_LEVEL:
        if not any(p.lower() == "chrome-bin/" + t for p in paths):
            problems.append("%s isn't at the archive's top" % t)

    if problems:
        fail(problems)
    print("check-installer: %d runtime files packed, %d left out on purpose; "
          "version %s throughout" % (len(wanted) - len(wanted & set(LEFT_OUT)),
                                     len(wanted & set(LEFT_OUT)), version))


if __name__ == "__main__":
    main()
