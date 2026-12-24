#!/usr/bin/env python3
"""Chromium's Windows installer, built on Linux (patches/31-win, LOAF-495).

  win/gen-installer.py <chromium work tree>

Called by scripts/gen-win.sh. mini_installer (setup.exe and the 7-Zip archive
of the browser it carries) is what installs Loafer per user and upgrades it in
place (LOAF-494). The names it uses are gen-identity.py's; this is what it
takes to build it at all from a Linux host.

  7-Zip          create_installer_archive.py packs the archive with 7-Zip.
                 Upstream runs the tree's own third_party/lzma_sdk/bin/
                 host_platform/7za; ungoogled's windows-compile-mini-
                 installer.patch looks 7-Zip up in the Windows registry
                 instead (`import winreg`), as it prunes those binaries and
                 builds on Windows. Cross-built here, there is no winreg:
                 the build failed with ModuleNotFoundError. Off Windows it
                 takes the tree's host 7za again; on Windows ungoogled's way
                 stays.
  what it packs  setup installs only what chrome.release lists, not the
                 build's runtime deps, as the zip does. The ad blocker's
                 lists and uBO's resources (loafer_adblock\\, read from
                 DIR_ASSETS: the version folder once installed) weren't in
                 it, and an installed Loafer would block nothing -- LOAF-486
                 again, through the installer. Compared on 0.8.68 with the
                 zip's 370 files, the rest it leaves out are left out on
                 purpose: elevation_service.exe and elevated_tracing_
                 service.exe (system-level installs only), angledata's
                 Vulkan mock and validation layers (tests), initialexe\\
                 (a build step's copy) and reading mode's Google Docs
                 helper manifest (Google Docs integration, upstream's own
                 list leaves it out too).
  the version    setup installs, upgrades or repairs by the archive's version
                 against the installed one (pv), and every Release on one
                 Chromium was 158.0.8127.88: a new Release would have been a
                 "repair". Windows' version is Loafer's instead, 0.8.68.0
                 (Alec, 2026-12-02): chrome/LOAFER_VERSION, written by
                 scripts/build.sh, read after chrome/VERSION by every version
                 resource and by the archive's script here, and by
                 kChromeVersion's own header, loafer_install_version.h, and
                 GN's chrome_version_full, which names the version folder's
                 assembly manifest (gen-identity.py, shared files).
                 CHROME_VERSION_MAJOR -- flag expiry, the policy templates
                 -- and what sites see -- version_info, the user agent --
                 stay Chromium's. The version folder is a side-by-side
                 assembly: its manifest names itself by the version and
                 loafer.exe's own manifest asks for that name
                 (chrome/app/version_assembly). Both read chrome/VERSION
                 alone at first, and the installed 0.8.68.0 wouldn't start
                 -- "side-by-side configuration is incorrect" -- as it asked
                 for 158.0.8127.88. Each version leaves its own manifest in
                 the out dir, and chrome.release packs every one:
                 scripts/build.sh deletes the others first.
  the Store      setup's request to the Microsoft Store for the Windows App
                 Runtime is off by a GN arg, build/args/win.gni.
  the card       LOAF-512: mini_installer showed nothing for the half minute
                 it took. It now shows Loafer's card, loafer_setup_card.cc in
                 overrides/: a thread of its own started in WMain, told when
                 setup starts and how it ended, and waited for at the end;
                 setup's own progress and result it reads from the registry.
                 The card links gdiplus.lib. --silent shows none.
                 mini_installer.ico, its logo and the installer's icon in
                 Explorer, is Loafer's (overrides/): it was Chromium's.
  downgrades     LOAF-571: setup remembers the last installer version with a
                 breaking change, 85.0.4169.0, a Chromium number, and below
                 it runs the installed version's own setup.exe to clean up
                 "for the downgrade" before it finishes. Loafer's numbers are
                 always below 85, so every install over a Loafer did: a
                 no-op while the old version's folder is there, but with it
                 gone (deleted by hand, 0.8.75 on a work PC) the step can't
                 start and the whole install rolls back -- "unspecified
                 error". It now runs only on a real downgrade, the installed
                 version newer than this one: installs already carry 85 in
                 their registry, so the gate has to be here, not in the
                 constant.
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%s: already applied" % what
    if src.count(old) != 1:
        sys.exit("gen-installer: %s: anchor found %d times in %s"
                 % (what, src.count(old), path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    return "%s: applied" % what


def main():
    root = sys.argv[1]
    lines = []
    lines.append(edit(root + "/chrome/tools/build/win/create_installer_archive.py",
        "def GetLZMAExec(build_dir):\n"
        "    # Taken from ungoogled-chromium's _extraction.py file, modified for Python 2\n"
        "    import winreg\n",
        "def GetLZMAExec(build_dir):\n"
        "    # Loafer (LOAF-495): cross-built off Windows there is no registry to\n"
        "    # find 7-Zip in; the tree's own host 7za packs the archive, as\n"
        "    # upstream's does.\n"
        "    if sys.platform != 'win32':\n"
        "        return os.path.join(build_dir, '..', '..', 'third_party',\n"
        "                            'lzma_sdk', 'bin', 'host_platform', '7za')\n"
        "    # Taken from ungoogled-chromium's _extraction.py file, modified for Python 2\n"
        "    import winreg\n",
        "create_installer_archive: 7-Zip off Windows"))
    lines.append(edit(root + "/chrome/process_version_rc_template.gni",
        '  _sources = [\n'
        '    "//chrome/VERSION",\n'
        '    branding_file_path,\n'
        '    lastchange_file,\n'
        '  ]\n',
        '  _sources = [\n'
        '    "//chrome/VERSION",\n'
        '    # Loafer (LOAF-495): its own version, read after VERSION.\n'
        '    "//chrome/LOAFER_VERSION",\n'
        '    branding_file_path,\n'
        '    lastchange_file,\n'
        '  ]\n',
        "version resources: Loafer's version"))
    lines.append(edit(root + "/chrome/tools/build/win/create_installer_archive.py",
        "    for line in open(version_file_path, 'r'):\n"
        "        line = line.rstrip()\n",
        "    # Loafer (LOAF-495): its own version, read after VERSION, as the\n"
        "    # version resources and kChromeVersion read it.\n"
        "    lines = open(version_file_path, 'r').readlines()\n"
        "    lines += open(os.path.join(os.path.dirname(version_file_path),\n"
        "                               'LOAFER_VERSION'), 'r').readlines()\n"
        "    for line in lines:\n"
        "        line = line.rstrip()\n",
        "create_installer_archive: Loafer's version"))
    for template in ("chrome_exe_manifest.template",
                     "version_assembly_manifest.template"):
        lines.append(edit(root + "/chrome/app/version_assembly/BUILD.gn",
            '  template_file = "%s"\n'
            '  sources = [ "//chrome/VERSION" ]\n' % template,
            '  template_file = "%s"\n'
            '  # Loafer (LOAF-495): its own version, read after VERSION.\n'
            '  sources = [\n'
            '    "//chrome/VERSION",\n'
            '    "//chrome/LOAFER_VERSION",\n'
            '  ]\n' % template,
            "version assembly: Loafer's version, " + template))
    lines.append(edit(root + "/chrome/installer/mini_installer/chrome.release",
        "IwaKeyDistribution\\manifest.json: %(VersionDir)s\\IwaKeyDistribution\\\n",
        "IwaKeyDistribution\\manifest.json: %(VersionDir)s\\IwaKeyDistribution\\\n"
        "#\n"
        "# Loafer's ad blocker: its lists and uBO's resources (LOAF-495).\n"
        "#\n"
        "loafer_adblock\\*.*: %(VersionDir)s\\loafer_adblock\\\n",
        "chrome.release: the ad blocker's lists"))
    mi = root + "/chrome/installer/mini_installer/"
    lines.append(edit(mi + "BUILD.gn",
        '    "write_to_disk.cc",\n'
        '    "write_to_disk.h",\n'
        '  ]\n'
        '\n'
        '  deps = [\n'
        '    "//base:compiler_specific",\n',
        '    "write_to_disk.cc",\n'
        '    "write_to_disk.h",\n'
        '\n'
        '    # Loafer (LOAF-512): the card that shows what the install does.\n'
        '    "loafer_setup_card.cc",\n'
        '    "loafer_setup_card.h",\n'
        '  ]\n'
        '  libs = [ "gdiplus.lib" ]\n'
        '\n'
        '  deps = [\n'
        '    "//base:compiler_specific",\n',
        "mini_installer: the card's sources"))
    lines.append(edit(mi + "mini_installer.cc",
        '#include "chrome/installer/mini_installer/enumerate_resources.h"\n',
        '#include "chrome/installer/mini_installer/enumerate_resources.h"\n'
        '#include "chrome/installer/mini_installer/loafer_setup_card.h"\n',
        "mini_installer.cc: the card's header"))
    lines.append(edit(mi + "mini_installer.cc",
        '  if (configuration.has_invalid_switch()) {\n'
        '    return ProcessExitResult(INVALID_OPTION);\n'
        '  }\n',
        '  if (configuration.has_invalid_switch()) {\n'
        '    return ProcessExitResult(INVALID_OPTION);\n'
        '  }\n'
        '\n'
        '  // Loafer (LOAF-512): the card, showing what the install does, unless\n'
        '  // --silent.\n'
        '  loafer_card::Show(module, configuration.command_line(),\n'
        '                    configuration.is_system_level());\n',
        "mini_installer.cc: the card shows"))
    lines.append(edit(mi + "mini_installer.cc",
        '  if (!GetWorkDir(module, &base_path, &exit_code)) {\n'
        '    return exit_code;\n'
        '  }\n',
        '  if (!GetWorkDir(module, &base_path, &exit_code)) {\n'
        '    loafer_card::Finish(exit_code.exit_code);  // Loafer (LOAF-512)\n'
        '    loafer_card::WaitUntilClosed();\n'
        '    return exit_code;\n'
        '  }\n',
        "mini_installer.cc: the card on no work dir"))
    lines.append(edit(mi + "mini_installer.cc",
        '  if (exit_code.IsSuccess()) {\n'
        '    exit_code = RunSetup(configuration, module, archive_name.get(),\n',
        '  if (exit_code.IsSuccess()) {\n'
        '    loafer_card::SetupStarting();  // Loafer (LOAF-512)\n'
        '    exit_code = RunSetup(configuration, module, archive_name.get(),\n',
        "mini_installer.cc: the card follows setup"))
    lines.append(edit(mi + "mini_installer.cc",
        '  if (configuration.should_delete_extracted_files()) {\n'
        '    DeleteExtractedFiles(module, setup_path, base_path, max_delete_attempts);\n'
        '  }\n',
        '  // Loafer (LOAF-512): the card says how it ended.\n'
        '  loafer_card::Finish(exit_code.exit_code);\n'
        '\n'
        '  if (configuration.should_delete_extracted_files()) {\n'
        '    DeleteExtractedFiles(module, setup_path, base_path, max_delete_attempts);\n'
        '  }\n',
        "mini_installer.cc: the card's ending"))
    lines.append(edit(mi + "mini_installer.cc",
        '  return exit_code;\n'
        '}\n'
        '\n'
        '}  // namespace mini_installer\n',
        '  // Loafer (LOAF-512): until the card is closed, or goes by itself.\n'
        '  loafer_card::WaitUntilClosed();\n'
        '  return exit_code;\n'
        '}\n'
        '\n'
        '}  // namespace mini_installer\n',
        "mini_installer.cc: wait for the card"))
    lines.append(edit(root + "/chrome/installer/setup/install_worker.cc",
        '  // Cleanup for breaking downgrade first in the post install to avoid\n'
        '  // overwriting any of the following post-install tasks.\n'
        '  AddDowngradeCleanupItems(new_version, list);\n',
        '  // Cleanup for breaking downgrade first in the post install to avoid\n'
        '  // overwriting any of the following post-install tasks.\n'
        '  // Loafer (LOAF-571): only on a real downgrade. Upstream\'s breaking\n'
        '  // version is a Chromium number, above every Loafer version, so every\n'
        '  // update ran the old version\'s setup.exe, and failed the install\n'
        '  // when that version\'s folder was gone.\n'
        '  const ProductState* loafer_installed =\n'
        '      original_state.GetProductState(installer_state.system_install());\n'
        '  if (loafer_installed && loafer_installed->version().IsValid() &&\n'
        '      loafer_installed->version() > new_version) {\n'
        '    AddDowngradeCleanupItems(new_version, list);\n'
        '  }\n',
        "install_worker.cc: downgrade cleanup only on a downgrade"))
    for line in lines:
        print("   " + line)


if __name__ == "__main__":
    main()
