// Loafer: links from other apps in a small window (LOAF-504).
//
// A link clicked in another app reaches Loafer as a URL on a second
// launch's command line, handed to the running browser
// (StartupBrowserCreator::ProcessCommandLineAlreadyRunning). With the switch
// on (Settings > Look and feel), StartupBrowserCreatorImpl hands those URLs
// here instead of opening them as tabs (gen-shell.py's edit there): each
// opens in a link window -- a popup-type window in Loafer's popup look
// (LOAF-268), with back, forward and the "Open in <space>" chip on its bar
// (loafer_popup_bar.cc) -- in the space of the window used last, its page
// in that space's profile's storage (LOAF-301). It isn't saved for the next
// launch (omit_from_session_restore), as a popup isn't.

#include "chrome/browser/ui/loafer/shell/link_window.h"

#include <algorithm>
#include <string>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/common/content_switches.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/display/display.h"
#include "ui/display/screen.h"
#include "ui/gfx/geometry/rect.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_LINUX)
#include "base/nix/xdg_util.h"
#endif

namespace loafer::shell {

namespace {

constexpr char kForceSwitch[] = "loafer-link-window";
// The smallest a remembered size is taken at.
constexpr int kMinWidth = 420;
constexpr int kMinHeight = 360;

bool Automated(const base::CommandLine& command_line) {
  return command_line.HasSwitch(switches::kRemoteDebuggingPort) ||
         command_line.HasSwitch(switches::kRemoteDebuggingPipe) ||
         command_line.HasSwitch(switches::kTestType);
}

PrefService* LocalState() {
  return g_browser_process ? g_browser_process->local_state() : nullptr;
}

// Centred on the screen new windows open on: the size given last, or a
// little over half the screen's width and two thirds of its height.
gfx::Rect InitialBounds() {
  const gfx::Rect work =
      display::Screen::Get()->GetDisplayForNewWindows().work_area();
  gfx::Size size(work.width() * 11 / 20, work.height() * 2 / 3);
  if (PrefService* ls = LocalState()) {
    const base::DictValue& saved = ls->GetDict(kLinkWindowSizePref);
    const std::optional<int> w = saved.FindInt("width");
    const std::optional<int> h = saved.FindInt("height");
    if (w && h && *w >= kMinWidth && *h >= kMinHeight) {
      size.SetSize(*w, *h);
    }
  }
  size.SetToMin(work.size());
  gfx::Rect bounds(size);
  bounds.set_origin(work.CenterPoint() -
                    gfx::Vector2d(size.width() / 2, size.height() / 2));
  return bounds;
}

BrowserWindowInterface* CreateLinkWindow(Profile* profile,
                                         const std::string& startup_id) {
  if (!profile || GetBrowserWindowCreationStatusForProfile(*profile) !=
                      BrowserWindowInterface::CreationStatus::kOk) {
    return nullptr;
  }
  BrowserWindowCreateParams params(BrowserWindowInterface::TYPE_POPUP,
                                   *profile, /*from_user_gesture=*/true);
  // Not saved, so not brought back (Alec, 2026-12-03); and its tab doesn't
  // keep the window's last session from being restored.
  params.omit_from_session_restore = true;
  params.initial_bounds = InitialBounds();
  params.initial_origin_specified =
      BrowserWindowCreateParams::ValueSpecified::kSpecified;
#if BUILDFLAG(IS_LINUX)
  params.startup_id = startup_id;
#endif
  BrowserWindowInterface* window = CreateBrowserWindow(std::move(params));
  // Marked before its page opens: the page's storage is the space's.
  if (window) {
    if (auto* spaces = SpacesServiceFactory::GetForProfile(profile)) {
      spaces->NoteLinkWindow(window);
    }
  }
  return window;
}

void OpenIn(BrowserWindowInterface* window, const GURL& url) {
  NavigateParams nav(window, url, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  nav.disposition = WindowOpenDisposition::kNewForegroundTab;
  nav.window_action = NavigateParams::WindowAction::kShowWindow;
  Navigate(&nav);
  if (IsStartupPlaceholderURL(url)) {
    MarkPlaceholderTab(nav.navigated_or_inserted_contents);
  }
}

}  // namespace

bool WantsLinkWindows(const base::CommandLine& command_line) {
  if (!LinkWindowEnabled()) {
    return false;
  }
  // A test's own launches open tabs, as they always did -- unless it asks.
  const base::CommandLine& self = *base::CommandLine::ForCurrentProcess();
  return command_line.HasSwitch(kForceSwitch) || self.HasSwitch(kForceSwitch) ||
         (!Automated(command_line) && !Automated(self));
}

BrowserWindowInterface* OpenLinkWindows(Profile* profile,
                                        const std::vector<GURL>& urls,
                                        const base::CommandLine& command_line) {
  std::string startup_id;
#if BUILDFLAG(IS_LINUX)
  // The desktop's token, so the window may come to the front (Wayland).
  auto token = base::nix::GetXdgActivationTokenFromCommandLine(command_line);
  if (!token) {
    token = base::nix::TakeXdgActivationToken();
  }
  startup_id = std::move(token).value_or("");
#endif
  BrowserWindowInterface* last = nullptr;
  for (const GURL& url : urls) {
    if (BrowserWindowInterface* window = CreateLinkWindow(profile, startup_id)) {
      OpenIn(window, url);
      last = window;
    }
  }
  return last;
}

BrowserWindowInterface* OpenEmptyLinkWindow(Profile* profile) {
  BrowserWindowInterface* window = CreateLinkWindow(profile, std::string());
  if (!window) {
    return nullptr;
  }
  OpenIn(window, StartupPlaceholderURL());
  // Where to go, as an empty main window asks: once it's on screen.
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](base::WeakPtr<BrowserWindowInterface> window) {
                       if (BrowserView* view =
                               window ? BrowserView::GetBrowserViewForBrowser(
                                            window.get())
                                      : nullptr) {
                         view->ShowLoaferCommandBar();
                       }
                     },
                     window->GetWeakPtr()));
  return window;
}

void SaveLinkWindowSize(const gfx::Size& size) {
  PrefService* ls = LocalState();
  if (!ls || size.width() < kMinWidth || size.height() < kMinHeight) {
    return;
  }
  ScopedDictPrefUpdate update(ls, kLinkWindowSizePref);
  update->Set("width", size.width());
  update->Set("height", size.height());
}

}  // namespace loafer::shell
