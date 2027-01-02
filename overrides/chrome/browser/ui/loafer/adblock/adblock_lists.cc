#include "chrome/browser/ui/loafer/adblock/adblock_lists.h"

#include <array>

#include "base/base_paths.h"
#include "base/files/file_util.h"
#include "base/path_service.h"
#include "build/build_config.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "chrome/browser/ui/loafer/adblock/adblock_service.h"
#include "chrome/common/chrome_paths.h"

#if BUILDFLAG(IS_ANDROID)
#include "base/android/apk_assets.h"
#include "base/files/file.h"
#include "base/files/memory_mapped_file.h"
#endif

namespace loafer::adblock {

namespace {

constexpr ListInfo kLists[] = {
    {"easylist", "easylist.txt", "EasyList", Kind::kAd,
     "https://easylist.to/easylist/easylist.txt"},
    {"easyprivacy", "easyprivacy.txt", "EasyPrivacy", Kind::kTracker,
     "https://easylist.to/easylist/easyprivacy.txt"},
    // uBlock Origin's own (LOAF-384): what calls its scriptlets -- YouTube's
    // ads, anti-adblock walls -- and the quick fixes, which change daily.
    {"ublock", "ublock-filters.txt", "uBlock filters", Kind::kAd,
     "https://ublockorigin.github.io/uAssets/filters/filters.txt",
     /*trusted=*/true},
    {"ublock-quick-fixes", "ublock-quick-fixes.txt",
     "uBlock filters, quick fixes", Kind::kAd,
     "https://ublockorigin.github.io/uAssets/filters/quick-fixes.txt",
     /*trusted=*/true},
};

// The value of a "! Key: value" line in the list's header, which is its first
// comment lines.
std::optional<std::string_view> HeaderValue(std::string_view text,
                                            std::string_view key) {
  for (std::string_view line : base::SplitStringPiece(
           text.substr(0, 4096), "\n", base::TRIM_WHITESPACE,
           base::SPLIT_WANT_NONEMPTY)) {
    if (line.starts_with("[")) {
      continue;
    }
    if (!line.starts_with("!")) {
      break;
    }
    line = base::TrimWhitespaceASCII(line.substr(1), base::TRIM_LEADING);
    if (base::StartsWith(line, key, base::CompareCase::INSENSITIVE_ASCII) &&
        line.substr(key.size()).starts_with(":")) {
      return base::TrimWhitespaceASCII(line.substr(key.size() + 1),
                                       base::TRIM_ALL);
    }
  }
  return std::nullopt;
}

// A time as a list's version: 202610261322.
uint64_t VersionAt(base::Time time) {
  base::Time::Exploded e;
  time.UTCExplode(&e);
  return static_cast<uint64_t>(e.year) * 100000000 +
         static_cast<uint64_t>(e.month) * 1000000 + e.day_of_month * 10000 +
         e.hour * 100 + e.minute;
}

}  // namespace

base::span<const ListInfo> Lists() {
  return kLists;
}

base::FilePath ShippedDir() {
  base::FilePath dir;
  base::PathService::Get(base::DIR_ASSETS, &dir);
  return dir.AppendASCII("loafer_adblock");
}

bool ReadShipped(std::string_view file, std::string* text) {
#if BUILDFLAG(IS_ANDROID)
  // Uncompressed in the APK (BUILD.gn's android_assets), so a plain read at
  // its offset.
  base::MemoryMappedFile::Region region;
  const int fd = base::android::OpenApkAsset(
      "assets/loafer_adblock/" + std::string(file), &region);
  if (fd < 0) {
    return false;
  }
  base::File apk(fd);
  text->resize(static_cast<size_t>(region.size));
  return apk.ReadAndCheck(region.offset,
                          base::as_writable_byte_span(*text));
#else
  return base::ReadFileToString(ShippedDir().AppendASCII(file), text);
#endif
}

base::FilePath DownloadedDir() {
  base::FilePath dir;
  base::PathService::Get(chrome::DIR_USER_DATA, &dir);
  return dir.AppendASCII("Loafer Ad Block Lists");
}

std::optional<uint64_t> ListVersion(std::string_view text) {
  uint64_t version = 0;
  if (const std::optional<std::string_view> value =
          HeaderValue(text, "Version");
      value && base::StringToUint64(*value, &version)) {
    return version;
  }
  // "! Last modified: Mon, 26 Oct 2026 13:22:50 +0000" -> 202610261322.
  const std::optional<std::string_view> modified =
      HeaderValue(text, "Last modified");
  base::Time time;
  if (!modified ||
      !base::Time::FromString(std::string(*modified).c_str(), &time)) {
    return std::nullopt;
  }
  return VersionAt(time);
}

bool IsFromTheFuture(uint64_t version) {
  return version > VersionAt(base::Time::Now() + base::Days(2));
}

std::optional<base::TimeDelta> ListExpires(std::string_view text) {
  const std::optional<std::string_view> value = HeaderValue(text, "Expires");
  if (!value) {
    return std::nullopt;
  }
  const std::vector<std::string_view> words = base::SplitStringPiece(
      *value, " ", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY);
  int n = 0;
  if (words.size() < 2 || !base::StringToInt(words[0], &n) || n <= 0) {
    return std::nullopt;
  }
  if (words[1].starts_with("day")) {
    return base::Days(n);
  }
  if (words[1].starts_with("hour")) {
    return base::Hours(n);
  }
  return std::nullopt;
}

size_t RuleCount(std::string_view text) {
  size_t rules = 0;
  for (std::string_view line : base::SplitStringPiece(
           text, "\n", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    if (!line.starts_with("!") && !line.starts_with("[")) {
      rules++;
    }
  }
  return rules;
}

bool IsText(std::string_view text) {
  return base::IsStringUTF8AllowingNoncharacters(text);
}

}  // namespace loafer::adblock
