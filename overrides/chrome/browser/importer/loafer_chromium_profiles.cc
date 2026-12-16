// Loafer: Chrome and its family's profiles, found (LOAF-527). See the header.
#include "chrome/browser/importer/loafer_chromium_profiles.h"

#include <algorithm>
#include <optional>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/path_service.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/threading/scoped_blocking_call.h"
#include "base/values.h"
#include "build/build_config.h"
#include "components/user_data_importer/common/importer_data_types.h"
#include "components/user_data_importer/common/importer_type.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include "base/base_paths_win.h"
#include "base/win/registry.h"
#endif

#if BUILDFLAG(IS_LINUX)
#include "base/environment.h"
#include "base/nix/xdg_util.h"
#include "base/process/launch.h"
#endif

namespace loafer {

namespace {

struct Brand {
  const char* key;
  // The name the user knows it by: "Brought over from Chrome".
  const char16_t* name;
  // Its user-data folder: under %LOCALAPPDATA% on Windows, under
  // ~/.config on Linux, under ~/Library/Application Support on macOS.
  const char* win_dir;
  const char* linux_dir;
  const char* mac_dir;
  // Windows: the .exe's name, as App Paths lists it, and the folders under
  // Program Files / %LOCALAPPDATA% it installs to; the ProgId its links
  // are registered under (a prefix: Vivaldi's and Chromium's carry a
  // suffix).
  const wchar_t* win_exe;
  const char* win_install;
  const wchar_t* win_progid;
  // Linux: its Flatpak id, its icon in the theme, and its .desktop file's
  // name (a prefix: vivaldi-stable.desktop).
  const char* flatpak;
  const char* icon;
  const char* desktop;
};

constexpr Brand kBrands[] = {
    {"chrome", u"Chrome", "Google/Chrome/User Data", "google-chrome",
     "Google/Chrome", L"chrome.exe", "Google/Chrome/Application", L"ChromeHTML",
     "com.google.Chrome", "google-chrome", "google-chrome"},
    {"edge", u"Edge", "Microsoft/Edge/User Data", "microsoft-edge",
     "Microsoft Edge", L"msedge.exe", "Microsoft/Edge/Application",
     L"MSEdgeHTM", "com.microsoft.Edge", "microsoft-edge", "microsoft-edge"},
    {"brave", u"Brave", "BraveSoftware/Brave-Browser/User Data",
     "BraveSoftware/Brave-Browser", "BraveSoftware/Brave-Browser", L"brave.exe",
     "BraveSoftware/Brave-Browser/Application", L"BraveHTML",
     "com.brave.Browser", "brave-browser", "brave-browser"},
    {"vivaldi", u"Vivaldi", "Vivaldi/User Data", "vivaldi", "Vivaldi",
     L"vivaldi.exe", "Vivaldi/Application", L"VivaldiHTM",
     "com.vivaldi.Vivaldi", "vivaldi", "vivaldi"},
    {"chromium", u"Chromium", "Chromium/User Data", "chromium", "Chromium",
     L"chrome.exe", "Chromium/Application", L"ChromiumHTM",
     "org.chromium.Chromium", "chromium", "chromium"},
};

[[maybe_unused]] const Brand* BrandByKey(std::string_view key) {
  for (const Brand& brand : kBrands) {
    if (key == brand.key) {
      return &brand;
    }
  }
  return nullptr;
}

base::FilePath TestRoot() {
  return base::CommandLine::ForCurrentProcess()->GetSwitchValuePath(
      kImportRootSwitch);
}

base::FilePath Under(const base::FilePath& base, const char* relative) {
  return base.Append(base::FilePath::FromUTF8Unsafe(relative))
      .NormalizePathSeparators();
}

// The user-data folders a brand may have here, in the order looked at.
std::vector<base::FilePath> UserDataDirs(const Brand& brand) {
  std::vector<base::FilePath> dirs;
  if (const base::FilePath root = TestRoot(); !root.empty()) {
    dirs.push_back(root.AppendASCII(brand.key));
    return dirs;
  }
#if BUILDFLAG(IS_WIN)
  base::FilePath local;
  if (base::PathService::Get(base::DIR_LOCAL_APP_DATA, &local)) {
    dirs.push_back(Under(local, brand.win_dir));
  }
#elif BUILDFLAG(IS_LINUX)
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  const base::FilePath config = base::nix::GetXDGDirectory(
      env.get(), base::nix::kXdgConfigHomeEnvVar, base::nix::kDotConfigDir);
  dirs.push_back(Under(config, brand.linux_dir));
  const base::FilePath home = base::GetHomeDir();
  dirs.push_back(Under(home.Append(".var/app").Append(brand.flatpak)
                           .Append("config"),
                       brand.linux_dir));
#elif BUILDFLAG(IS_MAC)
  dirs.push_back(
      Under(base::GetHomeDir().Append("Library/Application Support"),
            brand.mac_dir));
#endif
  return dirs;
}

bool HasData(const base::FilePath& profile_dir) {
  return base::PathExists(profile_dir.AppendASCII("Bookmarks")) ||
         base::PathExists(profile_dir.AppendASCII("History"));
}

// The profiles in one user-data folder: (folder name, the name shown).
std::vector<std::pair<std::string, std::u16string>> ProfilesIn(
    const base::FilePath& user_data) {
  std::vector<std::pair<std::string, std::u16string>> found;
  std::string json;
  std::optional<base::DictValue> state;
  if (base::ReadFileToString(user_data.AppendASCII("Local State"), &json)) {
    state = base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  }
  const base::DictValue* cache =
      state ? state->FindDictByDottedPath("profile.info_cache") : nullptr;
  if (!cache) {
    // No Local State to name them: Default alone, if it has anything.
    if (HasData(user_data.AppendASCII("Default"))) {
      found.emplace_back("Default", u"Default");
    }
    return found;
  }
  std::vector<std::string> order;
  if (const base::ListValue* listed =
          state->FindListByDottedPath("profile.profiles_order")) {
    for (const base::Value& dir : *listed) {
      if (dir.is_string() && cache->FindDict(dir.GetString())) {
        order.push_back(dir.GetString());
      }
    }
  }
  for (const auto [dir, info] : *cache) {
    if (!std::ranges::contains(order, dir)) {
      order.push_back(dir);
    }
  }
  for (const std::string& dir : order) {
    // A folder name from the file is never a path of its own.
    if (dir.empty() || dir.find_first_of("/\\") != std::string::npos ||
        dir == "." || dir == "..") {
      continue;
    }
    if (!HasData(user_data.AppendASCII(dir))) {
      continue;
    }
    const base::DictValue* info = cache->FindDict(dir);
    const std::string* name = info ? info->FindString("name") : nullptr;
    found.emplace_back(dir, base::UTF8ToUTF16(name ? *name : dir));
  }
  return found;
}

#if BUILDFLAG(IS_WIN)
base::FilePath WindowsExe(const Brand& brand) {
  // App Paths, the user's then the machine's -- but chrome.exe there is
  // Chrome's, never Chromium's.
  if (std::string_view(brand.key) != "chromium") {
    const std::wstring key =
        std::wstring(L"Software\\Microsoft\\Windows\\CurrentVersion\\App "
                     L"Paths\\") +
        brand.win_exe;
    for (HKEY root : {HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}) {
      base::win::RegKey reg(root, key.c_str(), KEY_READ);
      std::wstring exe;
      if (reg.Valid() && reg.ReadValue(L"", &exe) == ERROR_SUCCESS) {
        base::FilePath path(base::TrimString(exe, L"\"", base::TRIM_ALL));
        if (base::PathExists(path)) {
          return path;
        }
      }
    }
  }
  for (int key : {base::DIR_PROGRAM_FILES, base::DIR_PROGRAM_FILESX86,
                  base::DIR_LOCAL_APP_DATA}) {
    base::FilePath base;
    if (!base::PathService::Get(key, &base)) {
      continue;
    }
    const base::FilePath exe =
        Under(base, brand.win_install).Append(brand.win_exe);
    if (base::PathExists(exe)) {
      return exe;
    }
  }
  return base::FilePath();
}
#endif

#if BUILDFLAG(IS_LINUX)
// The largest of the theme's sizes we'd use, PNG only: the card shows it at
// 22 px, twice that on a dense screen.
base::FilePath LinuxIcon(const char* name, const char* flatpak) {
  std::vector<base::FilePath> roots;
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  roots.push_back(base::nix::GetXDGDirectory(env.get(), "XDG_DATA_HOME",
                                             ".local/share")
                      .Append("icons/hicolor"));
  roots.push_back(base::FilePath("/usr/share/icons/hicolor"));
  roots.push_back(
      base::FilePath("/var/lib/flatpak/exports/share/icons/hicolor"));
  roots.push_back(base::GetHomeDir().Append(
      ".local/share/flatpak/exports/share/icons/hicolor"));
  for (const char* size : {"64x64", "48x48", "128x128", "256x256", "32x32"}) {
    for (const base::FilePath& root : roots) {
      for (const char* file : {name, flatpak}) {
        if (!file) {
          continue;
        }
        const base::FilePath png = root.Append(size).Append("apps").Append(
            std::string(file) + ".png");
        if (base::PathExists(png)) {
          return png;
        }
      }
    }
  }
  const base::FilePath pixmap =
      base::FilePath("/usr/share/pixmaps").Append(std::string(name) + ".png");
  return base::PathExists(pixmap) ? pixmap : base::FilePath();
}
#endif

}  // namespace

void DetectChromiumProfiles(
    std::vector<user_data_importer::SourceProfile>* profiles) {
  base::ScopedBlockingCall scoped_blocking_call(FROM_HERE,
                                                base::BlockingType::MAY_BLOCK);
  // The test root stands in for the whole computer: Firefox's profiles and
  // the rest found before this are the machine's, not the check's.
  if (!TestRoot().empty()) {
    profiles->clear();
  }
  const std::string default_key = DefaultBrowserKey();
  std::vector<user_data_importer::SourceProfile> first;
  std::vector<user_data_importer::SourceProfile> rest;
  for (const Brand& brand : kBrands) {
    for (const base::FilePath& user_data : UserDataDirs(brand)) {
      if (!base::DirectoryExists(user_data)) {
        continue;
      }
      for (const auto& [dir, name] : ProfilesIn(user_data)) {
        user_data_importer::SourceProfile profile;
        profile.importer_name = brand.name;
        profile.importer_type = user_data_importer::TYPE_LOAFER_CHROMIUM;
        profile.source_path = user_data.AppendASCII(dir);
        profile.profile = name;
        profile.services_supported = user_data_importer::HISTORY |
                                     user_data_importer::FAVORITES |
                                     user_data_importer::SEARCH_ENGINES |
                                     user_data_importer::AUTOFILL_FORM_DATA;
        (default_key == brand.key ? first : rest).push_back(std::move(profile));
      }
    }
  }
  profiles->insert(profiles->begin(), first.begin(), first.end());
  profiles->insert(profiles->end(), rest.begin(), rest.end());
}

std::string DefaultBrowserKey() {
  base::ScopedBlockingCall scoped_blocking_call(FROM_HERE,
                                                base::BlockingType::MAY_BLOCK);
  if (const base::FilePath root = TestRoot(); !root.empty()) {
    std::string key;
    base::ReadFileToString(root.AppendASCII("default"), &key);
    return std::string(base::TrimWhitespaceASCII(key, base::TRIM_ALL));
  }
#if BUILDFLAG(IS_WIN)
  base::win::RegKey reg(HKEY_CURRENT_USER,
                        L"Software\\Microsoft\\Windows\\Shell\\Associations\\"
                        L"UrlAssociations\\https\\UserChoice",
                        KEY_READ);
  std::wstring progid;
  if (!reg.Valid() || reg.ReadValue(L"ProgId", &progid) != ERROR_SUCCESS) {
    return std::string();
  }
  for (const Brand& brand : kBrands) {
    if (base::StartsWith(progid, brand.win_progid)) {
      return brand.key;
    }
  }
  if (base::StartsWith(progid, L"FirefoxURL")) {
    return "firefox";
  }
#elif BUILDFLAG(IS_LINUX)
  std::string desktop;
  if (!base::GetAppOutput({"xdg-settings", "get", "default-web-browser"},
                          &desktop)) {
    return std::string();
  }
  desktop = std::string(base::TrimWhitespaceASCII(desktop, base::TRIM_ALL));
  for (const Brand& brand : kBrands) {
    if (base::StartsWith(desktop, brand.desktop) ||
        base::StartsWith(desktop, brand.flatpak)) {
      return brand.key;
    }
  }
  if (base::StartsWith(desktop, "firefox") ||
      base::StartsWith(desktop, "org.mozilla.firefox")) {
    return "firefox";
  }
#endif
  return std::string();
}

std::string BrowserKeyOf(const user_data_importer::SourceProfile& profile) {
  if (profile.importer_type == user_data_importer::TYPE_FIREFOX) {
    return "firefox";
  }
  if (profile.importer_type != user_data_importer::TYPE_LOAFER_CHROMIUM) {
    return std::string();
  }
  for (const Brand& brand : kBrands) {
    if (profile.importer_name == brand.name) {
      return brand.key;
    }
  }
  return std::string();
}

base::FilePath BrowserIconSource(
    const user_data_importer::SourceProfile& profile) {
  base::ScopedBlockingCall scoped_blocking_call(FROM_HERE,
                                                base::BlockingType::MAY_BLOCK);
  const std::string key = BrowserKeyOf(profile);
  if (key.empty()) {
    return base::FilePath();
  }
  if (const base::FilePath root = TestRoot(); !root.empty()) {
    const base::FilePath png = root.AppendASCII(key).AppendASCII("icon.png");
    return base::PathExists(png) ? png : base::FilePath();
  }
#if BUILDFLAG(IS_WIN)
  if (key == "firefox") {
    const base::FilePath exe = profile.app_path.AppendASCII("firefox.exe");
    return base::PathExists(exe) ? exe : base::FilePath();
  }
  const Brand* brand = BrandByKey(key);
  return brand ? WindowsExe(*brand) : base::FilePath();
#elif BUILDFLAG(IS_LINUX)
  if (key == "firefox") {
    return LinuxIcon("firefox", "org.mozilla.firefox");
  }
  const Brand* brand = BrandByKey(key);
  return brand ? LinuxIcon(brand->icon, brand->flatpak) : base::FilePath();
#else
  return base::FilePath();
#endif
}

}  // namespace loafer
