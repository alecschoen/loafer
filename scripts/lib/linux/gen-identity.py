#!/usr/bin/env python3
"""The product's names that only Linux builds use (patches/30-linux).

  linux/gen-identity.py <chromium work tree> <lower> <app id>

Called by scripts/gen-linux.sh with values from config.sh. Split out of
gen-identity.py (LOAF-464), which keeps the names every platform uses.

  desktop     base/version_info/nix/version_extra_utils.cc (was
              chrome/common/channel_info_posix.cc before M159)
              GetDesktopName() hardcodes "chromium-browser.desktop" for
              non-Google builds. GetProgramClassName() strips ".desktop" and
              the result becomes WM_CLASS -- which is the name your taskbar
              shows.

  names       the crash handler's path (crashpad_linux.cc), the app id and
              portal session (version_extra_utils.cc), the icon name
              (shell_integration_linux.cc), the installer's files
              (chrome/installer/linux/BUILD.gn) and the media controls' D-Bus
              name (system_media_controls_linux.cc): loafer, and BUNDLE_ID
              for the app id (LOAF-179); the default data folder, which holds
              the crash database (chrome_paths_linux.cc, LOAF-180).
"""
import sys


def edit(path, old, new, what, allow_missing=False):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%s: already applied" % what
    if old not in src:
        if allow_missing:
            return "%s: ANCHOR MISSING (skipped)" % what
        sys.exit("error: %s anchor not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%s: done" % what


def desktop_name(path, lower):
    old = '  return "chromium-browser.desktop";'
    new = (
        "  // GetProgramClassName() strips the .desktop suffix and the result becomes\n"
        "  // WM_CLASS, which is the name Linux taskbars and alt-tab display. Leaving\n"
        "  // the upstream value here is why a fully branded build still says\n"
        "  // \"Chromium\" in the task switcher.\n"
        '  return "%s.desktop";' % lower
    )
    return edit(path, old, new, "desktop name")


def linux_names(root, lower, app_id):
    """The Linux half of gen-identity.py's process_names (LOAF-179)."""
    out = []
    out.append(edit(root + "/components/crash/core/app/crashpad_linux.cc",
                    '    handler_path = handler_path.Append("chrome_crashpad_handler");\n',
                    '    // Loafer (LOAF-179): components/crash/core/app/BUILD.gn.\n'
                    '    handler_path = handler_path.Append("%s_crashpad_handler");\n' % lower,
                    "crash handler path"))
    extra = root + "/base/version_info/nix/version_extra_utils.cc"
    out.append(edit(extra,
                    '  static constexpr std::string_view kAppName = "org.chromium.Chromium";\n',
                    '  // Loafer (LOAF-179): the app id systemd\'s scope and the portals see;\n'
                    '  // packaging installs a hidden %s.desktop to match.\n'
                    '  static constexpr std::string_view kAppName = "%s";\n' % (app_id, app_id),
                    "app id"))
    out.append(edit(extra,
                    '  static constexpr std::string_view kSessionNamePrefix = "chromium";\n',
                    '  static constexpr std::string_view kSessionNamePrefix = "%s";  // Loafer\n' % lower,
                    "portal session name"))
    out.append(edit(root + "/chrome/browser/shell_integration_linux.cc",
                    '#else  // BUILDFLAG(CHROMIUM_BRANDING)\n  return "chromium-browser";\n#endif\n',
                    '#else  // BUILDFLAG(CHROMIUM_BRANDING)\n'
                    '  return "%s";  // Loafer (LOAF-179): the icon the packaging installs\n'
                    '#endif\n' % lower,
                    "icon name"))
    # Chromium's own Linux installer targets name both files too; an
    # official build's GN evaluates them and checks each is generated.
    inst = root + "/chrome/installer/linux/BUILD.gn"
    out.append(edit(inst,
                    'packaging_files_executables = [\n'
                    '  "$root_out_dir/chrome",\n'
                    '  "$root_out_dir/chrome_crashpad_handler",\n',
                    'packaging_files_executables = [\n'
                    '  # Loafer (LOAF-179): the executables\' names.\n'
                    '  "$root_out_dir/%s",\n'
                    '  "$root_out_dir/%s_crashpad_handler",\n' % (lower, lower),
                    "installer: packaged files"))
    out.append(edit(inst,
                    '  binary_input = "$root_out_dir/chrome"\n',
                    '  binary_input = "$root_out_dir/%s"  # Loafer (LOAF-179)\n' % lower,
                    "installer: strip executable"))
    out.append(edit(inst,
                    '  binary_input = "$root_out_dir/chrome_crashpad_handler"\n',
                    '  binary_input = "$root_out_dir/%s_crashpad_handler"  # Loafer (LOAF-179)\n' % lower,
                    "installer: strip crash handler"))
    # The media controls' D-Bus name (the player's shown name, Identity, is
    # already the product's).
    out.append(edit(root + "/components/system_media_controls/linux/system_media_controls_linux.cc",
                    '    "org.mpris.MediaPlayer2.chromium.instance%i";\n',
                    '    "org.mpris.MediaPlayer2.%s.instance%%i";  // Loafer (LOAF-179)\n' % lower,
                    "media controls bus name"))
    # Chromium's default data folder (LOAF-180). Every launch passes
    # --user-data-dir, but the crash database (DIR_CRASH_DUMPS) stays under
    # the default: ~/.config/chromium, a real Chromium's folder where there
    # is one. ~/.config/loafer is the packaged Loafer's profile.
    out.append(edit(root + "/chrome/common/chrome_paths_linux.cc",
                    '#else\n  std::string data_dir_basename = "chromium";\n#endif\n',
                    '#else\n'
                    '  // Loafer (LOAF-180): its own, not a Chromium\'s beside it.\n'
                    '  std::string data_dir_basename = "%s";\n'
                    '#endif\n' % lower,
                    "default data folder"))
    return out


def main():
    if len(sys.argv) != 4:
        sys.exit("usage: linux/gen-identity.py <src_root> <lower> <app id>")
    root, lower, app_id = sys.argv[1:4]
    # M159 moved GetDesktopName() into base/version_info/nix/
    # version_extra_utils.cc; channel_info_posix.cc now only forwards to it.
    print("   " + desktop_name(root + "/base/version_info/nix/version_extra_utils.cc", lower))
    for line in linux_names(root, lower, app_id):
        print("   " + line)


if __name__ == "__main__":
    main()
