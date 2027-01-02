#!/usr/bin/env python3
"""Downloads of programs ask before they are kept, and on Windows carry its
mark again (LOAF-671). Beside them, the https-only list's year (LOAF-672).

  gen-downloads.py <chromium work tree>

Loafer builds without Safe Browsing, and Chromium's table of file types that
can harm a computer went with it: a page could put a program in the downloads
folder without a word. The table is a file in the browser and asks nobody
anything, so desktop gets it back, the rest of Safe Browsing stays out:

  - the BUILD files: the table and what reads it, on desktop whatever
    safe_browsing_mode says. Loafer Mobile shares these patches and keeps
    Android as it is.
  - download_target_determiner.cc: Chromium's own rules on when to ask. A
    program a page starts by itself, or one clicked on a site first opened
    today; never one whose place was chosen. An extension's file is left out:
    Loafer's install question (LOAF-93) asks about that. The answer is given
    in the sidebar (loafer_downloads_bridge.cc).
  - chrome_file_system_access_permission_context.cc: the same types saved by a
    page through the file picker get Chromium's own dialog.
  - base_file.cc: on Windows a download is marked as from the internet, which
    ungoogled's disable-download-quarantine took out. Written directly, with
    no address in it, so nothing on the computer says where a file came from.
    Files a page saves itself are gen-saved-file-mark.py's.
  - transport_security_state.cc: the list of sites that only open over https
    was dropped 70 days after the build. An old one is still right about
    nearly every site, and without it the first visit can be read or changed
    on the way, so it stays for a year.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


HAVE = "#if BUILDFLAG(SAFE_BROWSING_AVAILABLE)\n"
TABLE = "#if BUILDFLAG(SAFE_BROWSING_AVAILABLE) || !BUILDFLAG(IS_ANDROID)\n"
GN_NOTE = "  # Loafer (LOAF-671): the table of file types, on desktop too.\n"
GN_DEP = "//components/safe_browsing/content/common/file_type_policies"


def table(root):
    edit(root + "/components/safe_browsing/content/common/file_type_policies/BUILD.gn",
         "if (safe_browsing_mode != 0) {\n",
         "# Loafer (LOAF-671): on desktop without the rest of Safe Browsing.\n"
         "if (safe_browsing_mode != 0 || !is_android) {\n",
         "the table's reader")
    edit(root + "/components/resources/BUILD.gn",
         "  if (safe_browsing_mode > 0) {\n",
         GN_NOTE + "  if (safe_browsing_mode > 0 || !is_android) {\n",
         "the table, made")
    edit(root + "/components/resources/safe_browsing_resources.grdp",
         '  <if expr="safe_browsing_mode != 0">\n',
         '  <if expr="safe_browsing_mode != 0 or not is_android">\n',
         "the table, packed")
    edit(root + "/chrome/browser/download/BUILD.gn",
         '  if (safe_browsing_mode != 0) {\n'
         '    deps += [\n'
         '      "//components/safe_browsing/content/browser/download:download_stats",\n'
         '      "%s",\n'
         '    ]\n'
         '  }\n' % GN_DEP,
         '  if (safe_browsing_mode != 0) {\n'
         '    deps += [\n'
         '      "//components/safe_browsing/content/browser/download:download_stats",\n'
         '      "%s",\n'
         '    ]\n'
         '  } else if (!is_android) {\n'
         '    # Loafer (LOAF-671)\n'
         '    deps += [ "%s" ]\n'
         '  }\n' % (GN_DEP, GN_DEP),
         "downloads read it")
    edit(root + "/chrome/browser/file_system_access/BUILD.gn",
         '  if (safe_browsing_mode != 0) {\n    deps += [ "%s" ]\n' % GN_DEP,
         GN_NOTE +
         '  if (safe_browsing_mode != 0 || !is_android) {\n    deps += [ "%s" ]\n' % GN_DEP,
         "the file picker reads it")
    dialog = root + "/chrome/browser/ui/file_system_access/BUILD.gn"
    for part, what in (('    sources += [ "file_system_access_dangerous_file_dialog.h" ]\n', "header"),
                       ('    sources += [ "file_system_access_dangerous_file_dialog.cc" ]\n', "source")):
        edit(dialog,
             "  if (safe_browsing_mode != 0) {\n" + part,
             GN_NOTE + "  if (safe_browsing_mode != 0 || !is_android) {\n" + part,
             "the file picker's dialog, its " + what)


def downloads(root):
    f = root + "/chrome/browser/download/download_target_determiner.cc"
    edit(f,
         HAVE +
         '#include "components/safe_browsing/content/browser/download/download_stats.h"\n'
         '#include "components/safe_browsing/content/common/file_type_policies/file_type_policies.h"\n',
         TABLE +
         '#include "components/safe_browsing/content/common/file_type_policies/file_type_policies.h"\n'
         '#endif\n\n' +
         HAVE +
         '#include "components/safe_browsing/content/browser/download/download_stats.h"\n',
         "determiner: include")
    edit(f,
         HAVE +
         "  base::FilePath file_display_name = GetFileDisplayName();\n"
         "  DownloadFileType::DangerLevel danger_level =\n"
         "      safe_browsing::FileTypePolicies::GetInstance()->GetFileDangerLevel(\n"
         "          file_display_name, download_->GetURL(), GetProfile()->GetPrefs());\n",
         "#if !BUILDFLAG(SAFE_BROWSING_AVAILABLE) && BUILDFLAG(ENABLE_EXTENSIONS_CORE)\n"
         "  // Loafer (LOAF-671): an extension is asked about before it is installed\n"
         "  // (LOAF-93), whichever way its file came. Not twice, nor when it's only\n"
         "  // kept as a file (ungoogled's extension-mime-request-handling flag).\n"
         "  if (extensions::util::IsExtensionDownload(*download_) ||\n"
         "      GetFileDisplayName().MatchesExtension(\n"
         "          extensions::kExtensionFileExtension)) {\n"
         "    return DownloadFileType::NOT_DANGEROUS;\n"
         "  }\n"
         "#endif\n\n" +
         TABLE +
         "  // Loafer (LOAF-671): the types that can harm a computer ask, without the\n"
         "  // rest of Safe Browsing, whose settings aren't there to be read.\n"
         "  base::FilePath file_display_name = GetFileDisplayName();\n"
         "  DownloadFileType::DangerLevel danger_level =\n"
         "      safe_browsing::FileTypePolicies::GetInstance()->GetFileDangerLevel(\n"
         "          file_display_name, download_->GetURL(), /*prefs=*/nullptr);\n",
         "determiner: when to ask")


def picker(root):
    f = root + "/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc"
    edit(f,
         '#include "chrome/browser/safe_browsing/download_protection/download_protection_util.h"\n'
         '#include "chrome/browser/ui/file_system_access/file_system_access_dangerous_file_dialog.h"\n'
         '#include "components/safe_browsing/content/common/file_type_policies/file_type_policies.h"\n'
         '#endif\n',
         '#include "chrome/browser/safe_browsing/download_protection/download_protection_util.h"\n'
         '#endif\n\n' +
         TABLE +
         '#include "chrome/browser/ui/file_system_access/file_system_access_dangerous_file_dialog.h"\n'
         '#include "components/safe_browsing/content/common/file_type_policies/file_type_policies.h"\n'
         '#endif\n',
         "file picker: include")
    for after, what in (
            ("void ShowFileSystemAccessDangerousFileDialogOnUIThread(\n", "the question"),
            ("safe_browsing::DownloadFileType::DangerLevel GetFileTypeDangerLevel(\n", "the type"),
            ("  return GetFileTypeDangerLevel(path) ==\n", "types never written"),
            ("  // If attempting to save a file with a dangerous extension, prompt the user\n", "asked on saving")):
        edit(f, HAVE + after, TABLE + after, "file picker: " + what)


def mark(root):
    f = root + "/components/download/internal/common/base_file.cc"
    edit(f,
         '#include "crypto/hash.h"\n',
         '#include "crypto/hash.h"\n'
         '\n#if BUILDFLAG(IS_WIN)\n'
         '#include "components/services/quarantine/quarantine.h"\n'
         '#endif\n',
         "Windows' mark: include")
    edit(f,
         "    OnAnnotationDoneCallback on_annotation_done_callback) {\n"
         "  std::move(on_annotation_done_callback)\n",
         "    OnAnnotationDoneCallback on_annotation_done_callback) {\n"
         "#if BUILDFLAG(IS_WIN)\n"
         "  // Loafer (LOAF-671): Windows' mark for a file from the internet, so that\n"
         "  // it is careful with a program or a document opened later. No address in\n"
         "  // it, and a disk that can't keep it (FAT) never fails the download.\n"
         "  quarantine::SetInternetZoneIdentifierDirectly(full_path_, GURL(), GURL());\n"
         "#endif\n"
         "  std::move(on_annotation_done_callback)\n",
         "Windows' mark: on every download")


def https_list(root):
    edit(root + "/net/http/transport_security_state.cc",
         "  // We consider built-in information to be timely for 10 weeks.\n"
         "  return (base::Time::Now() - build_time).InDays() < 70 /* 10 weeks */;\n",
         "  // Loafer (LOAF-672): a year, not Chromium's 10 weeks. Only the list of\n"
         "  // sites that open over https asks this, and an old one is still right\n"
         "  // about nearly all of them.\n"
         "  return (base::Time::Now() - build_time).InDays() < 365;\n",
         "the https-only list: a year")


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-downloads.py <chromium_src_root>")
    root = sys.argv[1]
    table(root)
    downloads(root)
    picker(root)
    mark(root)
    https_list(root)


main()
