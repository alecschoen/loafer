#!/usr/bin/env python3
"""Chrome and its family in Chromium's importer (LOAF-527).

  gen-chromium-import.py <chromium work tree>

Chromium's importer reads Firefox, a bookmarks file, and on their systems
Safari, Internet Explorer and the old Edge -- never a browser built on
Chromium. Loafer's reader is a new importer type, TYPE_LOAFER_CHROMIUM, so
it comes through the same machinery as Firefox's (the profile-import
utility process, ExternalProcessImporterHost, ProfileWriter), and Settings'
"Import from another browser" lists Chrome, Edge, Brave, Vivaldi and
Chromium as the quick start's "Moving in" step does.

The new files are in overrides/:

  chrome/browser/importer/loafer_chromium_profiles.{h,cc}
      finding the profiles, the default browser, the browsers' icons
  chrome/utility/importer/loafer_chromium_importer.{h,cc}
      reading one: Bookmarks, History, Web Data's keywords and autofill

Here, Chromium's own files:

  components/user_data_importer/common/importer_type.h
      TYPE_LOAFER_CHROMIUM = 7, on every platform
  chrome/common/importer/profile_import_process_param_traits_macros.h
      the IPC range's top is the new type, on both its branches
  chrome/browser/importer/importer_uma.cc
      the switch has no default: the new type counts as unknown
  chrome/utility/importer/importer_creator.cc
      the new type makes a LoaferChromiumImporter
  chrome/browser/importer/importer_list.cc
      the profiles found, before the bookmarks-file entry
  chrome/browser/importer/BUILD.gn, chrome/utility/BUILD.gn
      the new files' sources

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


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-chromium-import.py <chromium_src_root>")
    root = sys.argv[1]

    edit(root + "/components/user_data_importer/common/importer_type.h",
         "#if BUILDFLAG(IS_WIN)\n"
         "  TYPE_EDGE = 6,\n"
         "#endif\n"
         "};\n",
         "#if BUILDFLAG(IS_WIN)\n"
         "  TYPE_EDGE = 6,\n"
         "#endif\n"
         "  // Loafer (LOAF-527): Chrome and the browsers built on Chromium.\n"
         "  TYPE_LOAFER_CHROMIUM = 7,\n"
         "};\n",
         "importer_type.h: the type")

    traits = root + \
        "/chrome/common/importer/profile_import_process_param_traits_macros.h"
    edit(traits,
         "                              user_data_importer::TYPE_UNKNOWN,\n"
         "                              user_data_importer::TYPE_EDGE)\n",
         "                              user_data_importer::TYPE_UNKNOWN,\n"
         "                              user_data_importer::TYPE_LOAFER_CHROMIUM)\n",
         "param traits: Windows' range")
    edit(traits,
         "                              user_data_importer::TYPE_UNKNOWN,\n"
         "                              user_data_importer::TYPE_BOOKMARKS_FILE)\n",
         "                              user_data_importer::TYPE_UNKNOWN,\n"
         "                              user_data_importer::TYPE_LOAFER_CHROMIUM)\n",
         "param traits: the others' range")

    edit(root + "/chrome/browser/importer/importer_uma.cc",
         "    case user_data_importer::TYPE_BOOKMARKS_FILE:\n"
         "      metrics_type = IMPORTER_METRICS_BOOKMARKS_FILE;\n"
         "      break;\n",
         "    case user_data_importer::TYPE_BOOKMARKS_FILE:\n"
         "      metrics_type = IMPORTER_METRICS_BOOKMARKS_FILE;\n"
         "      break;\n"
         "    // Loafer (LOAF-527): no bucket of its own; metrics are off.\n"
         "    case user_data_importer::TYPE_LOAFER_CHROMIUM:\n"
         "      metrics_type = IMPORTER_METRICS_UNKNOWN;\n"
         "      break;\n",
         "importer_uma.cc: the type")

    creator = root + "/chrome/utility/importer/importer_creator.cc"
    edit(creator,
         '#include "chrome/utility/importer/firefox_importer.h"\n',
         '#include "chrome/utility/importer/firefox_importer.h"\n'
         '#include "chrome/utility/importer/loafer_chromium_importer.h"\n',
         "importer_creator.cc: include")
    edit(creator,
         "    case user_data_importer::TYPE_BOOKMARKS_FILE:\n"
         "      return new BookmarksFileImporter();\n",
         "    case user_data_importer::TYPE_BOOKMARKS_FILE:\n"
         "      return new BookmarksFileImporter();\n"
         "    // Loafer (LOAF-527).\n"
         "    case user_data_importer::TYPE_LOAFER_CHROMIUM:\n"
         "      return new LoaferChromiumImporter();\n",
         "importer_creator.cc: the importer")

    lst = root + "/chrome/browser/importer/importer_list.cc"
    edit(lst,
         '#include "chrome/browser/shell_integration.h"\n',
         '#include "chrome/browser/importer/loafer_chromium_profiles.h"\n'
         '#include "chrome/browser/shell_integration.h"\n',
         "importer_list.cc: include")
    edit(lst,
         "#endif\n"
         "  if (include_interactive_profiles) {\n",
         "#endif\n"
         "  // Loafer (LOAF-527): Chrome and its family; the default browser's\n"
         "  // profiles first.\n"
         "  loafer::DetectChromiumProfiles(&profiles);\n"
         "  if (include_interactive_profiles) {\n",
         "importer_list.cc: Chrome's profiles")

    # The header beside Chromium's in the headers' target, which the
    # command bar's page depends on as Settings' does; the code in impl.
    ibuild = root + "/chrome/browser/importer/BUILD.gn"
    edit(ibuild,
         '    "importer_uma.h",\n'
         '    "in_process_importer_bridge.h",\n',
         '    "importer_uma.h",\n'
         '    "in_process_importer_bridge.h",\n'
         '    "loafer_chromium_profiles.h",\n',
         "importer/BUILD.gn: header")
    edit(ibuild,
         '    "importer_uma.cc",\n'
         '    "in_process_importer_bridge.cc",\n',
         '    "importer_uma.cc",\n'
         '    "in_process_importer_bridge.cc",\n'
         '    "loafer_chromium_profiles.cc",\n',
         "importer/BUILD.gn: sources")

    edit(root + "/chrome/utility/BUILD.gn",
         '      "importer/profile_import_impl.cc",\n'
         '      "importer/profile_import_impl.h",\n'
         '    ]\n',
         '      "importer/profile_import_impl.cc",\n'
         '      "importer/profile_import_impl.h",\n'
         '\n'
         '      # Loafer (LOAF-527): Chrome and its family.\n'
         '      "importer/loafer_chromium_importer.cc",\n'
         '      "importer/loafer_chromium_importer.h",\n'
         '    ]\n',
         "utility/BUILD.gn: sources")


if __name__ == "__main__":
    main()
