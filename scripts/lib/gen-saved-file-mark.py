#!/usr/bin/env python3
"""A file a page saves through the file picker carries Windows' mark for a
file from the internet, as a download does (LOAF-671, gen-downloads.py).

  gen-saved-file-mark.py <chromium work tree>

ungoogled's disable-download-quarantine took the mark out of
content/browser/file_system_access too. Here, not in gen-downloads.py:
content/browser/BUILD.gn is the shell layer's, and a file has one generator.
Written before the page hears the file is saved, on a worker, with no address
in it; a failure to write it changes nothing for the page.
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
        sys.exit("usage: gen-saved-file-mark.py <chromium_src_root>")
    root = sys.argv[1]
    edit(root + "/content/browser/BUILD.gn",
         '  if (is_win) {\n'
         '    deps += [ "//components/stylus_handwriting/win" ]\n'
         '  }\n',
         '  if (is_win) {\n'
         '    deps += [ "//components/stylus_handwriting/win" ]\n'
         '\n'
         '    # Loafer (LOAF-671): the mark on a file a page saves.\n'
         '    deps += [ "//components/services/quarantine" ]\n'
         '  }\n',
         "BUILD.gn: the mark's target")
    f = root + "/content/browser/file_system_access/file_system_access_safe_move_helper.cc"
    edit(f,
         '#include "storage/common/file_system/file_system_util.h"\n',
         '#include "storage/common/file_system/file_system_util.h"\n'
         '\n#if BUILDFLAG(IS_WIN)\n'
         '#include "components/services/quarantine/quarantine.h"\n'
         '#endif\n',
         "saved files: include")
    edit(f,
         "    base::File::Error result) {\n"
         "  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);\n"
         "  std::move(callback_).Run(file_system_access_error::FromFileError(result));\n",
         "    base::File::Error result) {\n"
         "  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);\n"
         "#if BUILDFLAG(IS_WIN)\n"
         "  // Loafer (LOAF-671): Windows' mark, as on a download.\n"
         "  if (result == base::File::FILE_OK && RequireQuarantine() &&\n"
         "      dest_url().type() == storage::kFileSystemTypeLocal) {\n"
         "    base::ThreadPool::PostTaskAndReply(\n"
         "        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},\n"
         "        base::BindOnce(\n"
         "            [](const base::FilePath& path) {\n"
         "              quarantine::SetInternetZoneIdentifierDirectly(path, GURL(),\n"
         "                                                            GURL());\n"
         "            },\n"
         "            dest_url().path()),\n"
         "        base::BindOnce(std::move(callback_), file_system_access_error::Ok()));\n"
         "    return;\n"
         "  }\n"
         "#endif\n"
         "  std::move(callback_).Run(file_system_access_error::FromFileError(result));\n",
         "saved files: marked")


main()
