#include "chrome/browser/ui/loafer/report/report_problem.h"

#include <memory>
#include <string>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/escape.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/version_info/version_info.h"
#include "build/build_config.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/loafer_version.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "ui/base/base_window.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_LINUX)
#include "base/environment.h"
#include "base/linux_util.h"
#include "base/nix/xdg_util.h"
#elif BUILDFLAG(IS_WIN)
#include "base/win/windows_version.h"
#else
#include "base/system/sys_info.h"
#endif

namespace loafer::report {
namespace {

// The forms in the public repository's .github/ISSUE_TEMPLATE; "version" and
// "os" are the ids of two of bug.yml's fields.
constexpr char kProblemForm[] =
    "https://github.com/alecschoen/loafer/issues/new?template=bug.yml";
constexpr char kIdeaForm[] =
    "https://github.com/alecschoen/loafer/issues/new?template=idea.yml";

#if BUILDFLAG(IS_LINUX)
const char* DesktopName(base::Environment& env) {
  switch (base::nix::GetDesktopEnvironment(&env)) {
    case base::nix::DESKTOP_ENVIRONMENT_CINNAMON:
      return "Cinnamon";
    case base::nix::DESKTOP_ENVIRONMENT_COSMIC:
      return "COSMIC";
    case base::nix::DESKTOP_ENVIRONMENT_DEEPIN:
      return "Deepin";
    case base::nix::DESKTOP_ENVIRONMENT_GNOME:
      return "GNOME";
    case base::nix::DESKTOP_ENVIRONMENT_KDE3:
    case base::nix::DESKTOP_ENVIRONMENT_KDE4:
    case base::nix::DESKTOP_ENVIRONMENT_KDE5:
    case base::nix::DESKTOP_ENVIRONMENT_KDE6:
      return "KDE Plasma";
    case base::nix::DESKTOP_ENVIRONMENT_LXQT:
      return "LXQt";
    case base::nix::DESKTOP_ENVIRONMENT_PANTHEON:
      return "Pantheon";
    case base::nix::DESKTOP_ENVIRONMENT_UKUI:
      return "UKUI";
    case base::nix::DESKTOP_ENVIRONMENT_UNITY:
      return "Unity";
    case base::nix::DESKTOP_ENVIRONMENT_XFCE:
      return "Xfce";
    case base::nix::DESKTOP_ENVIRONMENT_OTHER:
      return "";
  }
  return "";
}
#endif

// "Arch Linux, KDE Plasma on Wayland", "Windows 11". Reads a file on Linux,
// so not on the UI thread.
std::string SystemText() {
#if BUILDFLAG(IS_LINUX)
  std::string text = base::GetLinuxDistro();
  if (text.empty() || text == "Unknown") {
    text = "Linux";
  }
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  const std::string desktop = DesktopName(*env);
  const base::nix::SessionType session = base::nix::GetSessionType(*env);
  const std::string on =
      session == base::nix::SessionType::kWayland ? "on Wayland"
      : session == base::nix::SessionType::kX11   ? "on X11"
                                                  : "";
  if (!desktop.empty()) {
    base::StrAppend(&text, {", ", desktop});
  }
  if (!on.empty()) {
    base::StrAppend(&text, {" ", on});
  }
  return text;
#elif BUILDFLAG(IS_WIN)
  // Windows 11 still calls itself version 10; its build tells them apart.
  if (base::win::OSInfo::GetInstance()->version_type() ==
      base::win::SUITE_SERVER) {
    return "Windows Server";
  }
  return base::win::GetVersion() >= base::win::Version::WIN11 ? "Windows 11"
                                                              : "Windows 10";
#else
  return base::StrCat({base::SysInfo::OperatingSystemName(), " ",
                       base::SysInfo::OperatingSystemVersion()});
#endif
}

void OpenForm(base::WeakPtr<BrowserWindowInterface> browser, const GURL& url) {
  if (!browser) {
    return;
  }
  NavigateParams params(browser.get(), url, ui::PAGE_TRANSITION_AUTO_BOOKMARK);
  params.disposition = WindowOpenDisposition::kNewForegroundTab;
  ::Navigate(&params);
  // Asked from the Settings window, the form is in the one behind it.
  if (browser) {
    if (ui::BaseWindow* window = browser->GetWindow()) {
      window->Activate();
    }
  }
}

}  // namespace

std::u16string VersionText() {
  return base::StrCat(
      {u"Loafer ", kLoaferVersion, u" · Chromium ",
       base::UTF8ToUTF16(version_info::GetVersionNumber()),
       version_info::IsOfficialBuild() ? u"" : u" (Dev build)"});
}

void OpenProblemForm(BrowserWindowInterface* browser) {
  if (!browser) {
    return;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
      base::BindOnce(&SystemText),
      base::BindOnce(
          [](base::WeakPtr<BrowserWindowInterface> browser,
             std::string system) {
            // Escaped with %20 and %2B: a build after a Release has a + in it.
            OpenForm(browser,
                     GURL(base::StrCat(
                         {kProblemForm, "&version=",
                          base::EscapeQueryParamValue(
                              base::UTF16ToUTF8(VersionText()), false),
                          "&os=", base::EscapeQueryParamValue(system, false)})));
          },
          browser->GetWeakPtr()));
}

void OpenIdeaForm(BrowserWindowInterface* browser) {
  if (browser) {
    OpenForm(browser->GetWeakPtr(), GURL(kIdeaForm));
  }
}

}  // namespace loafer::report
