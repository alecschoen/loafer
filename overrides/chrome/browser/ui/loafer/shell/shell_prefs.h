// Loafer shell switches (phase E). Local State, so every window of every
// profile agrees; the sidebar is the primary UI and the native toolbar is an
// optional extra.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_SHELL_PREFS_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_SHELL_PREFS_H_

#include <string>

class BrowserWindowInterface;
class PrefRegistrySimple;
namespace content {
class WebUIDataSource;
}
namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer::shell {

// "loafer.shell.toolbar_hidden": the native toolbar (omnibox row) is not
// shown in normal windows. Default true: Ctrl+L opens the command bar and
// the sidebar carries navigation.
extern const char kToolbarHiddenPref[];

// "loafer.shell.sidebar_hidden": how a new window's sidebar starts --
// collapsed to nothing, the page with the whole window, or shown. Each
// window then keeps its own (LoaferSidebarPeek::UserHidden(), LOAF-378), and
// each change in a normal window saves it here. Default false.
extern const char kSidebarHiddenPref[];

// "loafer.shell.new_tab_opens_command_bar": a new tab starts as a command
// bar, and the tab is created only once something is chosen -- so the window
// never fills with identical blank tabs. Default true.
extern const char kNewTabOpensCommandBarPref[];

// "loafer.shell.keep_window_on_last_tab_close": closing the last tab leaves
// an empty window instead of quitting the app. Default true.
extern const char kKeepWindowOnLastTabClosePref[];

// "loafer.shell.content_margin" (LOAF-250): the coloured margin around the
// page, in DIPs, from Settings > Look and feel's slider. Local State, so every
// window agrees; each window re-lays itself out when it changes. Clamped to
// [kMinContentMargin, kMaxContentMargin]: below 4 the page's rounded corners
// would cut into the window's edge.
extern const char kContentMarginPref[];
inline constexpr int kDefaultContentMargin = 14;
inline constexpr int kMinContentMargin = 4;
inline constexpr int kMaxContentMargin = 24;
void SetContentMargin(int margin);

// Set while the first minute after an automatic reopen after a crash runs
// (LOAF-89); still set at the next launch means that run crashed in it.
extern const char kCrashReopenPendingPref[];

// "loafer.middle_click_autoscroll", a profile pref (LOAF-103): pressing the
// mouse wheel on a page scrolls it as the pointer moves away, as Firefox and
// Windows do. Default true; Settings > Appearance turns it off. It reaches
// pages as WebPreferences::middle_click_autoscroll_enabled, and PrefWatcher
// re-sends it to open tabs when it changes.
extern const char kMiddleClickAutoscrollPref[];
// Picture-in-picture (LOAF-116), Settings > Appearance: a playing video pops
// out when you switch tab or space (default on), and when Loafer is
// minimised or covered (default off; only with the first on).
extern const char kPipOnTabSwitchPref[];
extern const char kPipWhenCoveredPref[];
// The quick start (LOAF-181), a profile's: whether its first window shows
// the guide. A new profile (SpacesService seeding its first space) is set to
// show it; an existing one is marked seen without showing it. Skip, Esc or
// the last step mark it seen; ⋯ > Quick start opens it again regardless.
extern const char kQuickStartStatePref[];
// The downloads whose file was dragged out of the sheet and moved (LOAF-314),
// by GUID: a list of strings, each gone once its download leaves the list.
extern const char kMovedDownloadsPref[];
enum class QuickStartState { kUnknown = 0, kShow = 1, kSeen = 2 };

// F11: |browser|'s window is fullscreen for the browser itself -- not for a
// page (a video, the Fullscreen API), which keeps nothing on screen. The
// sidebar then acts as hidden, reached by the peek (LOAF-98).
bool InBrowserFullscreen(BrowserWindowInterface* browser);

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);
// The per-profile ones (registered from browser_prefs.cc).
void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);
bool ToolbarHidden();
void SetToolbarHidden(bool hidden);
void ToggleToolbar();
bool SidebarHidden();
void SetSidebarHidden(bool hidden);
void ToggleSidebar();
bool NewTabOpensCommandBar();
// Links from other apps open in a small window (LOAF-504), Local State,
// on by default: Settings > Look and feel. The size that window was last
// given, "loafer.shell.link_window_size" ({width, height}), opens the next.
extern const char kLinkWindowPref[];
extern const char kLinkWindowSizePref[];
bool LinkWindowEnabled();
bool KeepWindowOnLastTabClose();
// The sidebar's menu row beside the window's buttons, one line for both, in
// place of under them (LOAF-597). Local State, off by default: one choice for
// every space, whatever its theme, so nothing under it moves with a switch.
extern const char kTopOneLinePref[];
bool TopOneLine();
// The shell draws its own frame on normal windows regardless of the profile's
// stored "use system title bar" preference.
bool AlwaysCustomFrame();
// The interface font (LOAF-326), Local State: one of kUiFonts' ids,
// "open-sans" by default. Loafer's pages and Chromium's WebUI draw their
// text in it; every stack ends in the system font, which draws any character
// the face doesn't have.
extern const char kUiFontPref[];
struct UiFontChoice {
  const char* id;
  // The CSS family, quoted; empty for the system font itself.
  const char* family;
  // As Settings names it.
  const char* name;
};
inline constexpr UiFontChoice kUiFonts[] = {
    {"open-sans", "'Open Sans'", "Open Sans"},
    {"system", "", "System font"},
    {"inter", "'Inter'", "Inter"},
    {"atkinson-next", "'Atkinson Hyperlegible Next'", "Atkinson Hyperlegible"},
    {"nunito", "'Nunito'", "Nunito"},
    {"source-sans-3", "'Source Sans 3'", "Source Sans 3"},
};
inline constexpr char kDefaultUiFont[] = "open-sans";
// The chosen id, a known one (the default for anything else).
std::string UiFont();
void SetUiFont(const std::string& id);
// The CSS family Loafer is drawn in, quoted, empty for the system font: the
// chosen one, or that of the theme for everywhere if it has its own
// (LOAF-589).
std::string UiFontFamily();
// Its font-family stack: "'Open Sans', system-ui, sans-serif", or
// "system-ui, sans-serif" for the system font.
std::string UiFontStack();
// The chosen font's stack whatever the theme: for Loafer's own pages, each in
// its space's theme, which put its own face over it themselves
// (loafer_space_colors.ts).
std::string ChosenUiFontStack();
// The theme every space wears unless it has one of its own (LOAF-589), Local
// State: the id of one in loafer_themes.h, by default Loafer's own look. What
// a space in it shows: SpacesService::ShownLook(). The font can change with
// it, so what follows kUiFontPref follows this too.
extern const char kThemePref[];
// Loafer's for one this Loafer doesn't have.
std::string Theme();
// The one saved, whichever: a newer Loafer's, from another device, is kept
// and passed on (LOAF-594). SetTheme() refuses only what couldn't be a
// theme's id.
std::string SavedTheme();
void SetTheme(const std::string& theme);
// loafer_themes.h's themes for a page's loadTimeData, "loaferThemes" and the
// person's own, "loaferOwnThemes": every Loafer page draws spaces from them (loafer_space_colors.ts), from its first
// paint.
void AddThemesToSource(content::WebUIDataSource* source);
// Pixels of window colour around the page, so the content floats inside the
// window instead of filling it (Arc/Zen framing). 0 in fullscreen. The
// slider's kContentMarginPref (LOAF-250).
int ContentMargin();
// Corner radius for that floating page.
int ContentCornerRadius();
// Corner radius of a restored window, all four corners (LOAF-56): the page's
// radius plus the margin, so the window's curve runs around the page's.
// Square when maximised, tiled or fullscreen. On Windows the system rounds
// the window itself, at 8 on Windows 11 (LOAF-471).
int WindowCornerRadius();
// How far an empty window's page is lightened from the space colour,
// towards white (0 = the space colour, 1 = white).
float EmptyPageLighten();
// The frame draws no window buttons; the sidebar draws its own. Not on
// Windows, where they are Windows' own in a strip above the page (LOAF-471).
bool HideFrameCaptionButtons();
// Margin above the page: the caption strip, so the window buttons are never
// drawn over web content.
int ContentTopMargin();
// Windows' caption buttons' strip along the top of the window (LOAF-471):
// its height, and how much lower the page starts than ContentTopMargin()
// while the sidebar is docked and the strip is above the page. 0 elsewhere.
int CaptionStripHeight();
int CaptionStripExtra();

// After a crash, whether to reopen the last session as an ordinary launch
// would -- no "Restore pages?" -- rather than Chrome's crash handling, which
// asks first (LOAF-89). Yes, unless the last automatic reopen itself crashed
// within a minute: then a tab may be what crashes the browser, and asking is
// what keeps it from crashing on every launch. Decided once per process, and
// only asked about a launch after a crash.
bool ReopenAfterCrash();
// A clean shutdown: whatever happens next was not a crash soon after an
// automatic reopen.
void ClearCrashReopen();

}  // namespace loafer::shell

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_SHELL_PREFS_H_
