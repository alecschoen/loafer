#!/usr/bin/env python3
"""The product's names that only Windows builds use (patches/31-win, LOAF-475).

  win/gen-identity.py <chromium work tree> <Product> <lower> <app id>

Called by scripts/gen-win.sh with values from config.sh. The names every
platform compiles -- chrome/BUILD.gn's executable, chrome_constants.cc's
Windows names -- are gen-identity.py's, behind is_win.

Without these the Windows build is Chromium to the system: its data folder
%LOCALAPPDATA%\\Chromium\\User Data, HKCU\\Software\\Chromium, the ProgId
ChromiumHTM, the AppUserModelId Chromium. Beside a Chromium on the same
machine it shared that registry key, took over its default-browser
registration and its taskbar button -- and both wrote their tracked prefs'
MACs to Software\\Chromium\\PreferenceMACs\\Default, each invalidating the
other's homepage and search engine even with separate profiles.

  install mode   chrome/install_static/chromium_install_modes.h: the
                 product path and app name (-> the data folder, the
                 registry key, Crashpad's database), the app id (BUNDLE_ID,
                 as Linux's app id: taskbar grouping, toasts, jump lists),
                 the ProgIds, CLSIDs of Loafer's own (uuid5 of BUNDLE_ID and
                 the role, so stable and in no config; the IIDs stay, they
                 are in .idl files and only a system installer uses them),
                 per-user only until there is an installer (part 6), and no
                 direct-launch scheme (loafer: is the internal pages').
  executable     loafer.exe: the installer constant the browser's own
                 restart relaunches, chrome_proxy's PWA launches, the
                 version resource's file name, reorder-imports.py's names,
                 the installer's visual elements manifest. The DLLs keep
                 Chromium's names, as Brave's do; nobody sees them.
"""
import sys
import uuid


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%s: already applied" % what
    if old not in src:
        sys.exit("error: %s anchor not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%s: done" % what


def guid_struct(u):
    """A GUID as chromium_install_modes.h writes one."""
    b = u.bytes
    tail = ", ".join("0x%02X" % x for x in b[8:])
    return "{0x%08X, 0x%04X, 0x%04X, {%s}}" % (
        int.from_bytes(b[0:4], "big"), int.from_bytes(b[4:6], "big"),
        int.from_bytes(b[6:8], "big"), tail)


def install_mode(path, product, app_id):
    out = []
    ns = uuid.uuid5(uuid.NAMESPACE_DNS, app_id)
    toast = uuid.uuid5(ns, "toast-activator")
    elevator = uuid.uuid5(ns, "elevator")
    tracing = uuid.uuid5(ns, "tracing-service")
    out.append(edit(path,
        'inline constexpr wchar_t kProductPathName[] = L"Chromium";',
        '// Loafer (LOAF-475): %%LOCALAPPDATA%%\\%s\\User Data, HKCU\\Software\\%s.\n'
        'inline constexpr wchar_t kProductPathName[] = L"%s";' % (product, product, product),
        "product path"))
    out.append(edit(path,
        '        .base_app_name = L"Chromium",              // A distinct base_app_name.\n'
        '        .base_app_id = L"Chromium",                // A distinct base_app_id.\n'
        '        .browser_prog_id_prefix = L"ChromiumHTM",  // Browser ProgID prefix.\n'
        '        .browser_prog_id_description =\n'
        '            L"Chromium HTML Document",  // Browser ProgID description.\n'
        '        .direct_launch_url_scheme = "chromium",\n'
        '        .pdf_prog_id_prefix = L"ChromiumPDF",  // PDF ProgID prefix.\n'
        '        .pdf_prog_id_description =\n'
        '            L"Chromium PDF Document",  // PDF ProgID description.\n',
        '        // Loafer (LOAF-475): its own names, so it never takes over a\n'
        '        // Chromium\'s registration or taskbar button. The app id is\n'
        '        // Linux\'s (BUNDLE_ID); no direct-launch scheme, as loafer: is\n'
        '        // the internal pages\' and Linux registers none.\n'
        '        .base_app_name = L"%s",\n'
        '        .base_app_id = L"%s",\n'
        '        .browser_prog_id_prefix = L"%sHTM",\n'
        '        .browser_prog_id_description = L"%s HTML Document",\n'
        '        .direct_launch_url_scheme = "",\n'
        '        .pdf_prog_id_prefix = L"%sPDF",\n'
        '        .pdf_prog_id_description = L"%s PDF Document",\n'
        % (product, app_id, product, product, product, product),
        "names"))
    out.append(edit(path,
        '        .toast_activator_clsid = {0x635EFA6F,\n'
        '                                  0x08D6,\n'
        '                                  0x4EC9,\n'
        '                                  {0xBD, 0x14, 0x8A, 0x0F, 0xDE, 0x97, 0x51,\n'
        '                                   0x59}},  // Toast Activator CLSID.\n'
        '        .elevator_clsid = {0xD133B120,\n'
        '                           0x6DB4,\n'
        '                           0x4D6B,\n'
        '                           {0x8B, 0xFE, 0x83, 0xBF, 0x8C, 0xA1, 0xB1,\n'
        '                            0xB0}},  // Elevator CLSID.\n',
        '        // Loafer (LOAF-475): CLSIDs of its own, uuid5 of its app id and\n'
        '        // the role (scripts/lib/win/gen-identity.py).\n'
        '        .toast_activator_clsid = %s,  // {%s}\n'
        '        .elevator_clsid = %s,  // {%s}\n'
        % (guid_struct(toast), str(toast).upper(), guid_struct(elevator), str(elevator).upper()),
        "toast and elevator CLSIDs"))
    out.append(edit(path,
        '        .tracing_service_clsid = {0x83f69367,\n'
        '                                  0x442d,\n'
        '                                  0x447f,\n'
        '                                  {0x8b, 0xcc, 0x0e, 0x3f, 0x97, 0xbe, 0x9c,\n'
        '                                   0xf2}},  // SystemTraceSession CLSID.\n',
        '        .tracing_service_clsid = %s,  // {%s}\n'
        % (guid_struct(tracing), str(tracing).upper()),
        "tracing CLSID"))
    out.append(edit(path,
        '        .supports_system_level = true,  // Supports system-level installs.\n',
        '        // Loafer (LOAF-475): per-user only until it has an installer, so a\n'
        '        // copy under Program Files still registers as the default browser.\n'
        '        .supports_system_level = false,\n',
        "per-user only"))
    return out


def main():
    if len(sys.argv) != 5:
        sys.exit("usage: win/gen-identity.py <src_root> <Product> <lower> <app id>")
    root, product, lower, app_id = sys.argv[1:5]
    exe = lower + ".exe"
    lines = install_mode(root + "/chrome/install_static/chromium_install_modes.h",
                         product, app_id)
    lines.append(edit(root + "/chrome/installer/util/util_constants.h",
        'inline constexpr wchar_t kChromeExe[] = L"chrome.exe";',
        '// Loafer (LOAF-475): chrome/BUILD.gn names the executable so; the\n'
        '// browser\'s own restart relaunches it by this name.\n'
        'inline constexpr wchar_t kChromeExe[] = L"%s";' % exe,
        "installer: executable"))
    lines.append(edit(root + "/chrome/chrome_proxy/chrome_proxy_main_win.cc",
        '    FILE_PATH_LITERAL("chrome.exe");',
        '    FILE_PATH_LITERAL("%s");  // Loafer (LOAF-475)' % exe,
        "chrome_proxy: executable"))
    lines.append(edit(root + "/chrome/app/chrome_exe.ver",
        "ORIGINAL_FILENAME=chrome.exe", "ORIGINAL_FILENAME=%s" % exe,
        "version resource: file name"))
    lines.append(edit(root + "/chrome/installer/setup/setup_constants.cc",
        'L"chrome.VisualElementsManifest.xml"',
        'L"%s.VisualElementsManifest.xml"' % lower,
        "installer: visual elements manifest"))
    p = root + "/build/win/reorder-imports.py"
    lines.append(edit(p,
        "    input_image = os.path.join(input_dir, 'chrome.exe')\n"
        "    output_image = os.path.join(output_dir, 'chrome.exe')\n",
        "    # Loafer (LOAF-475): chrome/BUILD.gn names the executable so.\n"
        "    input_image = os.path.join(input_dir, '%s')\n"
        "    output_image = os.path.join(output_dir, '%s')\n" % (exe, exe),
        "reorder-imports: executable"))
    lines.append(edit(p,
        "    for fname in glob.iglob(os.path.join(input_dir, 'chrome.exe.*')):\n",
        "    for fname in glob.iglob(os.path.join(input_dir, '%s.*')):\n" % exe,
        "reorder-imports: its pdb"))
    # The installer's archive: its inputs and the list of what it packs.
    lines.append(edit(root + "/chrome/installer/mini_installer/BUILD.gn",
        '    "$root_out_dir/chrome.exe",\n',
        '    "$root_out_dir/%s",  # Loafer (LOAF-475)\n' % exe,
        "mini_installer: archive input"))
    lines.append(edit(root + "/chrome/installer/mini_installer/chrome.release",
        "chrome.exe: %(ChromeDir)s\\\n",
        "%s: %%(ChromeDir)s\\\n" % exe,
        "chrome.release: the executable"))
    for line in lines:
        print("   " + line)


if __name__ == "__main__":
    main()
