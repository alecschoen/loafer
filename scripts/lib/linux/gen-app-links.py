#!/usr/bin/env python3
"""Links for other apps on KDE (LOAF-550).

  linux/gen-app-links.py <chromium work tree>

Chromium hands an app's own link to xdg-open, which on KDE is kde-open, and
kde-open reads it with Qt's QUrl::fromUserInput. Qt takes what follows :// for
a host name, and one with characters no host name has -- Certum's
certumkoalaservice://protocol=koala;task=... -- is no address to it, so it
puts http:// in front and opens the default browser: Loafer again, in a small
window, at http://certumkoalaservice//protocol=koala. The app never heard of
it.

Such a link goes through `gio open` instead, which looks up the app registered
for it in the same mimeapps.list and hands it over as it is. Every other link,
and every other desktop, keeps xdg-open.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: linux/gen-app-links.py <chromium_src_root>")
    cc = sys.argv[1] + "/chrome/browser/platform_util_linux.cc"

    edit(cc, '#include "base/containers/unique_ptr_adapters.h"\n',
         '#include "base/containers/unique_ptr_adapters.h"\n'
         '#include "base/environment.h"\n',
         "platform_util_linux.cc: include")
    edit(cc,
         "void OnLaunchOptionsCreated(const std::string& command,\n",
         "// Loafer (LOAF-550): whether KDE's opener would take |url|, an app's own\n"
         "// link, for a website's: Qt accepts only a host name after the ://, and\n"
         "// what it doesn't accept is opened with http:// in front.\n"
         "bool KdeMisreads(const GURL& url) {\n"
         "  if (url.IsStandard() || !url.has_host() ||\n"
         "      base::ContainsOnlyChars(url.host(),\n"
         '                              "abcdefghijklmnopqrstuvwxyz"\n'
         '                              "ABCDEFGHIJKLMNOPQRSTUVWXYZ"\n'
         '                              "0123456789.-")) {\n'
         "    return false;\n"
         "  }\n"
         "  const std::unique_ptr<base::Environment> env = base::Environment::Create();\n"
         "  switch (base::nix::GetDesktopEnvironment(env.get())) {\n"
         "    case base::nix::DESKTOP_ENVIRONMENT_KDE4:\n"
         "    case base::nix::DESKTOP_ENVIRONMENT_KDE5:\n"
         "    case base::nix::DESKTOP_ENVIRONMENT_KDE6:\n"
         "      return true;\n"
         "    default:\n"
         "      return false;\n"
         "  }\n"
         "}\n"
         "\n"
         'constexpr char kGio[] = "gio";\n'
         "\n"
         "void OnLaunchOptionsCreated(const std::string& command,\n",
         "platform_util_linux.cc: KdeMisreads")
    edit(cc,
         "  argv.push_back(command);\n"
         "  argv.push_back(arg);\n",
         "  argv.push_back(command);\n"
         "  if (command == kGio) {\n"
         '    argv.push_back("open");\n'
         "  }\n"
         "  argv.push_back(arg);\n",
         "platform_util_linux.cc: gio open")
    edit(cc,
         "      XDGEmail(url.spec());\n"
         "    } else {\n",
         "      XDGEmail(url.spec());\n"
         "    } else if (KdeMisreads(url)) {\n"
         "      RunCommand(kGio, base::FilePath(), url.spec());\n"
         "    } else {\n",
         "platform_util_linux.cc: hand-over")


if __name__ == "__main__":
    main()
