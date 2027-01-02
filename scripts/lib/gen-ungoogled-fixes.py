#!/usr/bin/env python3
"""Repairs to ungoogled-chromium's own patches that its release still needs,
and Google services newer than its patches.

  gen-ungoogled-fixes.py <chromium work tree>

Each one is a gap between what an ungoogled patch removes and what upstream
still calls; they run after patches/05-ungoogled, on its result. The anchor
is upstream's text; a missing anchor is an error, not a silent skip, so a fix
ungoogled has made itself shows up and can be dropped.

- (gone) profile_management_disclaimer_service.cc's test-only
  CreateManagedProfileForTesting branch, which the link couldn't find with
  managed_profile_creation_controller.cc out of the build: since
  156.0.8078.73 ungoogled's own patches empty OnProfileSeparationPoliciesFetched.
- pdf_features.cc (LOAF-259): the PDF viewer's "Save to Google Drive" button,
  kPdfSaveToDrive, is on by default, and ungoogled's patches predate it. Off,
  the viewer never builds its save-to-drive controls or bubble
  (pdfSaveToDriveEnabled is false), so nothing offers an upload to Drive.
- Android only (Loafer Mobile, LMOB-2): two of ungoogled-chromium-android's
  build fixes are to files this layer owns, so they live here rather than
  in loafer-mobile's vendored layer; both change nothing on desktop.
  registration.cc: no real-time URL allowlist component (Safe Browsing's,
  in Android's block). chrome_download_manager_delegate.cc: the prefs
  header Android's code needs, and download obfuscation only where Safe
  Browsing exists.
- pac_file_fetcher_impl.cc (LOAF-690): ungoogled takes the limit off the file
  that tells a browser which proxy to use, so a network could send one that
  fills the memory. Back, at 16 MB: Chromium's 1 MB is why ungoogled took it
  off, as lists of blocked sites come as such files.
- Windows (LOAF-690): no --disable-encryption, and no flag for it. It keeps
  the key of saved passwords and cookies as plain text.
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != 1:
        sys.exit("error: %s: anchor found %d times in %s" % (what, src.count(old), path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-ungoogled-fixes.py <chromium_src_root>")
    edit(sys.argv[1] + "/pdf/pdf_features.cc",
         "BASE_FEATURE(kPdfSaveToDrive, base::FEATURE_ENABLED_BY_DEFAULT);",
         "BASE_FEATURE(kPdfSaveToDrive, base::FEATURE_DISABLED_BY_DEFAULT);",
         "pdf_features.cc: Save to Google Drive off (LOAF-259)")

    # Android only (LMOB-2), from ungoogled-chromium-android's src-fix.
    edit(sys.argv[1] + "/chrome/browser/component_updater/registration.cc",
         "#if BUILDFLAG(IS_ANDROID)\n"
         "  RegisterRealTimeUrlChecksAllowlistComponent(cus);\n"
         "#endif  // BUIDLFLAG(IS_ANDROID)\n",
         "#if BUILDFLAG(IS_ANDROID)\n"
         "  // Loafer Mobile: Safe Browsing's allowlist component isn't built.\n"
         "#endif  // BUIDLFLAG(IS_ANDROID)\n",
         "registration.cc: no URL allowlist component on Android (LMOB-2)")
    dm = sys.argv[1] + "/chrome/browser/download/chrome_download_manager_delegate.cc"
    edit(dm,
         '#include "components/safe_browsing/core/common/features.h"\n',
         '#include "components/safe_browsing/core/common/features.h"\n'
         "#if BUILDFLAG(IS_ANDROID)\n"
         '#include "components/safe_browsing/core/common/safe_browsing_prefs.h"\n'
         "#endif\n",
         "chrome_download_manager_delegate.cc: Android's prefs header (LMOB-2)")
    edit(dm,
         "    download::DownloadItem* item) {\n"
         "#if BUILDFLAG(ENTERPRISE_CONTENT_ANALYSIS) || BUILDFLAG(IS_ANDROID)\n",
         "    download::DownloadItem* item) {\n"
         "#if BUILDFLAG(ENTERPRISE_CONTENT_ANALYSIS) || \\\n"
         "    (BUILDFLAG(IS_ANDROID) && BUILDFLAG(SAFE_BROWSING_AVAILABLE))\n",
         "chrome_download_manager_delegate.cc: obfuscation needs Safe Browsing (LMOB-2)")

    # LOAF-690.
    pac = sys.argv[1] + "/net/proxy_resolution/pac_file_fetcher_impl.cc"
    edit(pac,
         "const int kDefaultMaxResponseBytes = 1048576;  // 1 megabyte\n",
         "// Loafer (LOAF-690): Chromium has 1 megabyte.\n"
         "const int kDefaultMaxResponseBytes = 16 * 1048576;\n",
         "pac_file_fetcher_impl.cc: 16 MB")
    edit(pac,
         "    return false;\n  }\n\n\n  bytes_read_so_far_.append(",
         "    return false;\n  }\n\n"
         "  // Loafer (LOAF-690): the limit ungoogled takes out.\n"
         "  if (num_bytes + bytes_read_so_far_.size() >\n"
         "      static_cast<size_t>(max_response_bytes_)) {\n"
         "    result_code_ = ERR_FILE_TOO_BIG;\n"
         "    request->Cancel();\n"
         "    return false;\n  }\n\n"
         "  bytes_read_so_far_.append(",
         "pac_file_fetcher_impl.cc: the limit back")
    flags = sys.argv[1] + "/chrome/browser/ungoogled_platform_flag_entries.h"
    src = open(flags, encoding="utf-8").read()
    start, end = src.find('    {"disable-encryption",\n'), src.find('    {"disable-machine-id",\n')
    if not 0 < start < end:
        sys.exit("error: the disable-encryption flag's anchor not found in " + flags)
    open(flags, "w", encoding="utf-8").write(src[:start] + src[end:])
    print("   ungoogled_platform_flag_entries.h: no disable-encryption: done")
    asks = '  if (base::CommandLine::ForCurrentProcess()->HasSwitch("disable-encryption")) {\n'
    crypt = sys.argv[1] + "/components/os_crypt/async/browser/"
    edit(crypt + "os_crypt_win.cc",
         asks + "    *ciphertext = plaintext;\n    return true;\n  }\n  \n", "",
         "os_crypt_win.cc: always encrypts")
    edit(crypt + "os_crypt_win.cc",
         asks + "    *plaintext = ciphertext;\n    return true;\n  }\n\n", "",
         "os_crypt_win.cc: always decrypts")
    edit(crypt + "dpapi_key_provider.cc",
         asks + "    return std::vector<uint8_t>(ciphertext.begin(), ciphertext.end());\n  }\n", "",
         "dpapi_key_provider.cc: always decrypts")
    for name in ("os_crypt_win.cc", "dpapi_key_provider.cc"):
        edit(crypt + name, '#include "base/command_line.h"\n', "", name + ": its include")


if __name__ == "__main__":
    main()
