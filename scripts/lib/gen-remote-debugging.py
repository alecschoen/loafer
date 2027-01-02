#!/usr/bin/env python3
"""No remote debugging on the everyday profile, as Chrome has it (LOAF-697).

  gen-remote-debugging.py <chromium work tree> <product name, lower case>

--remote-debugging-port and --remote-debugging-pipe hand a program everything
in the profile, every login with it. Chromium 136 and later refuse both on the
default folder, but only in Google's own build: here that check is on, for
every platform it is written for. A folder of its own works as before, and the
refusal is Chromium's line on stderr.

It goes by the folder, not by how it was named. Upstream compares the two
paths as text, and only the named one has its symlinks resolved: with
~/.config a symlink, the everyday folder named by the Arch launcher passed for
another. So both are resolved, and Windows' upper and lower case count as one.
This runs before the message loop, where files may still be read.

On Linux a Loafer installed from its own build keeps its everyday profile in
~/.local/share/loafer-dev (scripts/run.sh): that one counts as the everyday
folder too, by its name and by where it leads, so another HOME doesn't hide it.

Every edit is anchored; a missing anchor is an error, not a silent skip.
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
    if len(sys.argv) != 3:
        sys.exit("usage: gen-remote-debugging.py <chromium_src_root> <product_name_lower>")
    daily = ".local/share/%s-dev" % sys.argv[2]
    p = sys.argv[1] + "/chrome/browser/devtools/remote_debugging_server.cc"
    edit(p, "bool g_enable_default_user_data_dir_check_for_chromium_branding_for_testing =\n"
            "    false;\n",
         "// Loafer (LOAF-697): on, as in Chrome.\n"
         "bool g_enable_default_user_data_dir_check_for_chromium_branding_for_testing =\n"
         "    true;\n",
         "remote_debugging_server.cc: the check on")
    edit(p, '#include "base/strings/string_split.h"\n',
         '#include "base/strings/strcat.h"\n'
         '#include "base/strings/string_split.h"\n',
         "remote_debugging_server.cc: an include")
    edit(p, "// Returns true, or a reason why remote debugging is not allowed.\n",
         "// Loafer (LOAF-697): whether the folder in use is the default one, also when\n"
         "// it's named another way: through a symlink, or in other case on Windows.\n"
         "bool IsDefaultUserDataDir() {\n"
         "  base::FilePath used, usual, real_used, real_usual;\n"
         "  if (chrome::IsUsingDefaultDataDirectory().value_or(true) ||\n"
         "      !base::PathService::Get(chrome::DIR_USER_DATA, &used) ||\n"
         "      !chrome::GetDefaultUserDataDirectory(&usual)) {\n"
         "    return true;\n"
         "  }\n"
         "#if BUILDFLAG(IS_LINUX)\n"
         "  // An installed build's everyday profile (scripts/run.sh).\n"
         "  constexpr char kInstalled[] = \"" + daily + "\";\n"
         "  base::FilePath real_installed;\n"
         "  const base::FilePath installed = base::GetHomeDir().Append(kInstalled);\n"
         "  if (base::NormalizeFilePath(used, &real_used) &&\n"
         "      (real_used.value().ends_with(base::StrCat({\"/\", kInstalled})) ||\n"
         "       (base::NormalizeFilePath(installed, &real_installed) &&\n"
         "        real_used == real_installed))) {\n"
         "    return true;\n"
         "  }\n"
         "#endif\n"
         "  if (!base::PathExists(usual)) {\n"
         "    return false;\n"
         "  }\n"
         "  if (!base::NormalizeFilePath(used, &real_used) ||\n"
         "      !base::NormalizeFilePath(usual, &real_usual)) {\n"
         "    return true;\n"
         "  }\n"
         "#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC)\n"
         "  return base::FilePath::CompareEqualIgnoreCase(real_used.value(),\n"
         "                                                real_usual.value());\n"
         "#else\n"
         "  return real_used == real_usual;\n"
         "#endif\n"
         "}\n"
         "\n"
         "// Returns true, or a reason why remote debugging is not allowed.\n",
         "remote_debugging_server.cc: the folder, however named")
    edit(p, "  std::optional<bool> is_default_user_data_dir =\n"
            "      chrome::IsUsingDefaultDataDirectory();\n",
         "  std::optional<bool> is_default_user_data_dir = IsDefaultUserDataDir();\n",
         "remote_debugging_server.cc: asked that way")


main()
