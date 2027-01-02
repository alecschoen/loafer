// Loafer (LOAF-512): the installer's card. See loafer_setup_card.h.
//
// The look is the maintainer's pick of three mockups (option A, 2026-12-05): a
// card in Loafer's navy (#1e2b4a, the Home space's), 14 px corners scaled with
// it, the logo and "Installing Loafer <version>", a slim bar in the light blue
// and the step's words under it. When it's over: a check, "Loafer <version>
// is installed", a line of what's next, and one button -- Open Loafer, or
// Restart Loafer when the update waits for a running Loafer -- or after a
// first install nothing to press, as setup opens Loafer itself and the card
// goes. A × closes the card once the install is over; Esc does too.
//
// Drawn with GDI+'s flat API (gdiplus.dll, on every Windows) onto a layered
// window's own pixels, its shadow included, at the monitor's DPI. The icons
// are Lucide's (circle-check, circle-alert, info, x; lucide-static 1.47.0,
// as gen-space-icons.py pins it): each is two or three of Lucide's own
// strokes on its 24-unit grid, drawn here as strokes, since GDI+ reads no
// SVG.

#ifdef UNSAFE_BUFFERS_BUILD
#pragma allow_unsafe_buffers
#endif

#include "chrome/installer/mini_installer/loafer_setup_card.h"

#include <windows.h>

#if defined(_M_X64) || defined(_M_IX86)
#include <immintrin.h>
#endif

#include "chrome/installer/mini_installer/mini_installer_resource.h"
#include "chrome/installer/mini_installer/mini_string.h"

// Floating point with no C runtime: the compiler marks its use with a
// reference to _fltused, which the CRT would define. "used": that reference
// is only added at code generation, after LTO (Release) has dropped a
// definition nothing seemed to need.
extern "C" __attribute__((used)) int _fltused = 0;

// GDI+'s flat API, as gdiplusflat.h declares it; that header needs the C++
// wrappers, which need operator new.
extern "C" {
struct GpGraphics;
struct GpBrush;
struct GpPath;
struct GpPen;
struct GpImage;
struct GpFontFamily;
struct GpFont;
struct GpStringFormat;
struct GpFontCollection;
struct GdipRect {
  float x, y, width, height;
};
struct GdipStartupInput {
  UINT32 version;
  void* debug_event_callback;
  BOOL suppress_background_thread;
  BOOL suppress_external_codecs;
};
int WINAPI GdiplusStartup(ULONG_PTR* token,
                          const GdipStartupInput* input,
                          void* output);
void WINAPI GdiplusShutdown(ULONG_PTR token);
int WINAPI GdipCreateBitmapFromScan0(INT width,
                                     INT height,
                                     INT stride,
                                     INT format,
                                     BYTE* scan0,
                                     GpImage** bitmap);
int WINAPI GdipGetImageGraphicsContext(GpImage* image, GpGraphics** graphics);
int WINAPI GdipDeleteGraphics(GpGraphics* graphics);
int WINAPI GdipDisposeImage(GpImage* image);
int WINAPI GdipSetSmoothingMode(GpGraphics* graphics, INT mode);
int WINAPI GdipSetPixelOffsetMode(GpGraphics* graphics, INT mode);
int WINAPI GdipSetTextRenderingHint(GpGraphics* graphics, INT hint);
int WINAPI GdipSetInterpolationMode(GpGraphics* graphics, INT mode);
int WINAPI GdipCreateSolidFill(DWORD argb, GpBrush** brush);
int WINAPI GdipDeleteBrush(GpBrush* brush);
int WINAPI GdipCreatePath(INT fill_mode, GpPath** path);
int WINAPI GdipDeletePath(GpPath* path);
int WINAPI GdipAddPathArc(GpPath* path,
                          float x,
                          float y,
                          float width,
                          float height,
                          float start_angle,
                          float sweep_angle);
int WINAPI GdipClosePathFigure(GpPath* path);
int WINAPI GdipFillPath(GpGraphics* graphics, GpBrush* brush, GpPath* path);
int WINAPI GdipFillEllipse(GpGraphics* graphics,
                           GpBrush* brush,
                           float x,
                           float y,
                           float width,
                           float height);
int WINAPI GdipCreatePen1(DWORD argb, float width, INT unit, GpPen** pen);
int WINAPI GdipDeletePen(GpPen* pen);
int WINAPI GdipSetPenLineCap197819(GpPen* pen, INT start, INT end, INT dash);
int WINAPI GdipSetPenLineJoin(GpPen* pen, INT join);
int WINAPI GdipDrawEllipse(GpGraphics* graphics,
                           GpPen* pen,
                           float x,
                           float y,
                           float width,
                           float height);
int WINAPI GdipDrawLine(GpGraphics* graphics,
                        GpPen* pen,
                        float x1,
                        float y1,
                        float x2,
                        float y2);
int WINAPI GdipCreateFontFamilyFromName(const WCHAR* name,
                                        GpFontCollection* collection,
                                        GpFontFamily** family);
int WINAPI GdipDeleteFontFamily(GpFontFamily* family);
int WINAPI GdipCreateFont(const GpFontFamily* family,
                          float size,
                          INT style,
                          INT unit,
                          GpFont** font);
int WINAPI GdipDeleteFont(GpFont* font);
int WINAPI GdipCreateStringFormat(INT flags,
                                  LANGID language,
                                  GpStringFormat** format);
int WINAPI GdipDeleteStringFormat(GpStringFormat* format);
int WINAPI GdipSetStringFormatAlign(GpStringFormat* format, INT align);
int WINAPI GdipSetStringFormatLineAlign(GpStringFormat* format, INT align);
int WINAPI GdipSetStringFormatTrimming(GpStringFormat* format, INT trimming);
int WINAPI GdipDrawString(GpGraphics* graphics,
                          const WCHAR* text,
                          INT length,
                          const GpFont* font,
                          const GdipRect* layout,
                          const GpStringFormat* format,
                          const GpBrush* brush);
int WINAPI GdipDrawImageRectI(GpGraphics* graphics,
                              GpImage* image,
                              INT x,
                              INT y,
                              INT width,
                              INT height);
}  // extern "C"

namespace mini_installer {
namespace loafer_card {
namespace {

// GDI+'s enums.
constexpr INT kPixelFormat32bppARGB = 0x0026200A;
constexpr INT kPixelFormat32bppPARGB = 0x000E200B;
constexpr INT kSmoothingAntiAlias = 4;
constexpr INT kPixelOffsetHalf = 4;
constexpr INT kTextAntiAliasGridFit = 3;
constexpr INT kInterpolationHighQualityBicubic = 7;
constexpr INT kUnitPixel = 2;
constexpr INT kLineCapRound = 2;
constexpr INT kDashCapRound = 2;
constexpr INT kLineJoinRound = 2;
constexpr INT kFontRegular = 0;
constexpr INT kFontBold = 1;
constexpr INT kAlignNear = 0;
constexpr INT kAlignCenter = 1;
constexpr INT kTrimEllipsisCharacter = 3;
constexpr INT kFormatNoWrap = 0x00001000;

// Where setup writes its progress and result (InstallerState::state_key_,
// install_static's unregistered key: "Software\" + kProductPathName).
constexpr wchar_t kStateKey[] = L"Software\\Loafer";
constexpr wchar_t kProgressValue[] = L"InstallerProgress";
constexpr wchar_t kErrorValue[] = L"InstallerError";
constexpr wchar_t kResultValue[] = L"InstallerResult";
constexpr wchar_t kUIStringValue[] = L"InstallerResultUIString";
constexpr wchar_t kLaunchValue[] = L"InstallerSuccessLaunchCmdLine";
// Where setup installs it, under %LOCALAPPDATA% (or %ProgramFiles%).
constexpr wchar_t kExeUnderRoot[] = L"\\Loafer\\Application\\loafer.exe";
// Asks a running Loafer to restart (StartupBrowserCreator, gen-shell.py),
// for an update that waited for it.
constexpr wchar_t kRestartSwitch[] = L" --loafer-restart-for-update";
constexpr wchar_t kWindowClass[] = L"LoaferSetupCard";

// setup's InstallStatus values the card tells apart (util_constants.h).
constexpr DWORD kFirstInstallSuccess = 0;
constexpr DWORD kHigherVersionExists = 4;
constexpr DWORD kInUseUpdated = 30;
constexpr DWORD kInUseDowngrade = 58;

// Colours, ARGB.
constexpr DWORD kNavy = 0xFF1E2B4A;
constexpr DWORD kTrack = 0x2EFFFFFF;
constexpr DWORD kBlue = 0xFF8FB3FF;
constexpr DWORD kWhite = 0xFFFFFFFF;
constexpr DWORD kDimWhite = 0xBFFFFFFF;
constexpr DWORD kButton = 0xFF5B8DEF;
constexpr DWORD kButtonHover = 0xFF6F9BF2;
constexpr DWORD kButtonPressed = 0xFF4F80E0;
constexpr DWORD kGreen = 0xFF8FE3B0;
constexpr DWORD kRed = 0xFFFF9A8A;
constexpr DWORD kCloseIdle = 0x99FFFFFF;
constexpr DWORD kCloseHoverBg = 0x1FFFFFFF;

// The layout, in DIPs.
constexpr int kWidth = 360;
constexpr int kPad = 22;
constexpr int kRadius = 14;
constexpr int kTickMs = 33;    // the card's frame, about 30 a second
constexpr int kMargin = 32;     // room for the shadow, all round
constexpr int kShadowDrop = 8;  // the shadow's offset down
constexpr int kShadowBlur = 24;

enum Phase : LONG { kUnpacking = 0, kSetup = 1, kDone = 2 };
enum Ending {
  kNone = 0,
  kFirstInstall,  // setup opens Loafer; the card goes by itself
  kOpen,
  kRestart,
  kNewer,
  kFailed,
};
enum Target { kNothing = 0, kPrimary = 1, kClose = 2 };

// One card per process, on a thread of its own: plain data, zeroed, so no
// constructor runs before the entry point.
struct Card {
  HMODULE module;
  bool system_level;
  HANDLE thread;
  volatile LONG phase;
  volatile LONG exit_code;

  // The card's thread only.
  HWND hwnd;
  ULONG_PTR gdiplus;
  UINT dpi;
  float shown;  // the bar, 0-100
  int stage;
  int frames;
  Ending ending;
  DWORD done_at;
  Target hover;
  Target pressed;
  int height_dip;
  wchar_t version[32];
  wchar_t title[96];
  wchar_t line[300];
  wchar_t button[32];
  wchar_t launch[MAX_PATH * 2];
  wchar_t window_text[160];
  BYTE* logo;  // ARGB, logo_px square
  int logo_px;
};
Card g_card;

// --- small helpers, as there is no C runtime -------------------------------

int Px(float dip, float scale) {
  return static_cast<int>(dip * scale + 0.5f);
}

float SquareRoot(float v) {
#if defined(_M_X64) || defined(_M_IX86)
  return _mm_cvtss_f32(_mm_sqrt_ss(_mm_set_ss(v)));
#else
  if (v <= 0) {
    return 0;
  }
  float r = v > 1 ? v : 1;
  for (int i = 0; i < 12; ++i) {
    r = 0.5f * (r + v / r);
  }
  return r;
#endif
}

void AppendNumber(wchar_t* buffer, size_t size, DWORD value) {
  wchar_t digits[12];
  int n = 0;
  do {
    digits[n++] = static_cast<wchar_t>(L'0' + value % 10);
    value /= 10;
  } while (value && n < 11);
  wchar_t text[12];
  for (int i = 0; i < n; ++i) {
    text[i] = digits[n - 1 - i];
  }
  text[n] = 0;
  SafeStrCat(buffer, size, text);
}

// " --silent" on the command line, as its own word.
bool AsksForSilence(const wchar_t* command_line) {
  if (!command_line) {
    return false;
  }
  static constexpr wchar_t kSilent[] = L"--silent";
  constexpr int kLength = sizeof(kSilent) / sizeof(wchar_t) - 1;
  for (const wchar_t* p = command_line; *p; ++p) {
    if (p != command_line && p[-1] != L' ' && p[-1] != L'\t') {
      continue;
    }
    int i = 0;
    while (i < kLength && p[i] == kSilent[i]) {
      ++i;
    }
    if (i == kLength && (p[i] == 0 || p[i] == L' ' || p[i] == L'\t')) {
      return true;
    }
  }
  return false;
}

HKEY Root() {
  return g_card.system_level ? HKEY_LOCAL_MACHINE : HKEY_CURRENT_USER;
}

bool ReadDword(const wchar_t* name, DWORD* value) {
  HKEY key = nullptr;
  if (::RegOpenKeyExW(Root(), kStateKey, 0, KEY_QUERY_VALUE | KEY_WOW64_32KEY,
                      &key) != ERROR_SUCCESS) {
    return false;
  }
  DWORD type = 0, size = sizeof(DWORD);
  const LONG result =
      ::RegQueryValueExW(key, name, nullptr, &type,
                         reinterpret_cast<BYTE*>(value), &size);
  ::RegCloseKey(key);
  return result == ERROR_SUCCESS && type == REG_DWORD;
}

bool ReadString(const wchar_t* name, wchar_t* out, DWORD chars) {
  out[0] = 0;
  HKEY key = nullptr;
  if (::RegOpenKeyExW(Root(), kStateKey, 0, KEY_QUERY_VALUE | KEY_WOW64_32KEY,
                      &key) != ERROR_SUCCESS) {
    return false;
  }
  DWORD type = 0, size = (chars - 1) * sizeof(wchar_t);
  const LONG result = ::RegQueryValueExW(key, name, nullptr, &type,
                                         reinterpret_cast<BYTE*>(out), &size);
  ::RegCloseKey(key);
  if (result != ERROR_SUCCESS || type != REG_SZ) {
    out[0] = 0;
    return false;
  }
  out[size / sizeof(wchar_t)] = 0;
  return out[0] != 0;
}

// mini_installer's own version resource: Loafer's version (LOAFER_VERSION,
// gen-installer.py), "0.8.75" from 0.8.75.0 and a build after a Release,
// 1.0.1.47, "1.0.1+47", as Settings > About writes it (LOAF-418).
void ReadVersion() {
  g_card.version[0] = 0;
  HRSRC info = ::FindResourceW(g_card.module, MAKEINTRESOURCEW(1),
                               MAKEINTRESOURCEW(16) /* RT_VERSION */);
  HGLOBAL loaded = info ? ::LoadResource(g_card.module, info) : nullptr;
  const DWORD* words =
      loaded ? static_cast<const DWORD*>(::LockResource(loaded)) : nullptr;
  if (!words) {
    return;
  }
  const DWORD count = ::SizeofResource(g_card.module, info) / sizeof(DWORD);
  for (DWORD i = 0; i + 4 < count; ++i) {
    if (words[i] != 0xFEEF04BD) {
      continue;
    }
    const DWORD ms = words[i + 2], ls = words[i + 3];
    wchar_t* v = g_card.version;
    const size_t size = sizeof(g_card.version) / sizeof(wchar_t);
    AppendNumber(v, size, HIWORD(ms));
    SafeStrCat(v, size, L".");
    AppendNumber(v, size, LOWORD(ms));
    SafeStrCat(v, size, L".");
    AppendNumber(v, size, HIWORD(ls));
    if (LOWORD(ls)) {
      SafeStrCat(v, size, L"+");
      AppendNumber(v, size, LOWORD(ls));
    }
    return;
  }
}

// The logo, mini_installer's own icon (Loafer's, overrides/), at |px|.
void LoadLogo(int px) {
  if (g_card.logo && g_card.logo_px == px) {
    return;
  }
  if (g_card.logo) {
    ::HeapFree(::GetProcessHeap(), 0, g_card.logo);
    g_card.logo = nullptr;
  }
  HICON icon = static_cast<HICON>(
      ::LoadImageW(g_card.module, MAKEINTRESOURCEW(IDI_MINI_INSTALLER),
                   IMAGE_ICON, px, px, LR_DEFAULTCOLOR));
  if (!icon) {
    return;
  }
  ICONINFO parts = {};
  if (::GetIconInfo(icon, &parts) && parts.hbmColor) {
    BYTE* pixels = static_cast<BYTE*>(
        ::HeapAlloc(::GetProcessHeap(), HEAP_ZERO_MEMORY,
                    static_cast<SIZE_T>(px) * px * 4));
    BITMAPINFO bmi = {};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = px;
    bmi.bmiHeader.biHeight = -px;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;
    HDC dc = ::GetDC(nullptr);
    if (pixels &&
        ::GetDIBits(dc, parts.hbmColor, 0, px, pixels, &bmi, DIB_RGB_COLORS) ==
            px) {
      g_card.logo = pixels;
      g_card.logo_px = px;
    } else if (pixels) {
      ::HeapFree(::GetProcessHeap(), 0, pixels);
    }
    ::ReleaseDC(nullptr, dc);
  }
  if (parts.hbmColor) {
    ::DeleteObject(parts.hbmColor);
  }
  if (parts.hbmMask) {
    ::DeleteObject(parts.hbmMask);
  }
  ::DestroyIcon(icon);
}

// --- what the card says -----------------------------------------------------

// setup's progress is ProgressCalculator's: 5 + 95 * stage / 12, rounded.
// Read back as the stage, each given the share of the bar it takes in time
// (unpacking the archive is most of an install), [low, high).
int StageFromProgress(DWORD progress) {
  int best = 0;
  int best_gap = 0x7fffffff;
  for (int stage = 1; stage <= 11; ++stage) {
    int gap = 95 * stage + 60 - 12 * static_cast<int>(progress);
    gap = gap < 0 ? -gap : gap;
    if (gap < best_gap) {
      best_gap = gap;
      best = stage;
    }
  }
  return best;
}

// |pace|: the seconds the bar takes to cover about two thirds of what is
// left of the stage's share. A stage gives no progress of its own, so the bar
// eases on through it, slower the nearer the end, and never stands still
// for long: unpacking took half a minute and more in the VM (LOAF-512), and
// a bar that got there in seconds and then waited looked hung.
struct StageSpan {
  float low, high, pace;
  const wchar_t* words;
};
// Indexed by setup's InstallerStage; 0 is mini_installer's own unpacking.
constexpr StageSpan kStages[] = {
    {0, 10, 6, L"Unpacking\x2026"},        // mini_installer
    {10, 14, 3, L"Getting ready\x2026"},   // PRECONDITIONS
    {14, 30, 20, L"Unpacking\x2026"},      // UNCOMPRESSING
    {30, 70, 20, L"Unpacking\x2026"},      // UNPACKING
    {70, 74, 4, L"Installing\x2026"},      // BUILDING
    {74, 86, 8, L"Installing\x2026"},      // EXECUTING
    {86, 88, 3, L"Setting up\x2026"},      // COPYING_PREFERENCES_FILE
    {88, 92, 3, L"Setting up\x2026"},      // CREATING_SHORTCUTS
    {92, 95, 3, L"Setting up\x2026"},      // REGISTERING_CHROME
    {95, 98, 3, L"Finishing\x2026"},       // REMOVING_OLD_VERSIONS
    {95, 98, 3, L"Undoing changes\x2026"}, // ROLLINGBACK
    {98, 100, 2, L"Finishing\x2026"},      // FINISHING
};

void ResolveEnding() {
  const DWORD exit_code = static_cast<DWORD>(g_card.exit_code);
  DWORD status = 0;
  const bool has_status = ReadDword(kErrorValue, &status);
  ReadString(kLaunchValue, g_card.launch,
             sizeof(g_card.launch) / sizeof(wchar_t));
  wchar_t* title = g_card.title;
  const size_t title_size = sizeof(g_card.title) / sizeof(wchar_t);
  wchar_t* line = g_card.line;
  const size_t line_size = sizeof(g_card.line) / sizeof(wchar_t);
  title[0] = line[0] = g_card.button[0] = 0;

  if (exit_code == 0) {
    if (has_status && status == kFirstInstallSuccess && !g_card.system_level) {
      g_card.ending = kFirstInstall;
    } else if (has_status &&
               (status == kInUseUpdated || status == kInUseDowngrade)) {
      g_card.ending = kRestart;
    } else {
      g_card.ending = kOpen;
    }
    SafeStrCopy(title, title_size, L"Loafer ");
    SafeStrCat(title, title_size, g_card.version);
    SafeStrCat(title, title_size, L" is installed");
    if (g_card.ending == kFirstInstall) {
      SafeStrCopy(line, line_size, L"Opening Loafer\x2026");
    } else if (g_card.ending == kRestart) {
      SafeStrCopy(line, line_size, L"Restart Loafer to use it.");
      SafeStrCopy(g_card.button, 32, L"Restart Loafer");
    } else {
      SafeStrCopy(line, line_size, L"Open it now, or later from the Start menu.");
      SafeStrCopy(g_card.button, 32, L"Open Loafer");
    }
  } else if (exit_code == kHigherVersionExists) {
    g_card.ending = kNewer;
    SafeStrCopy(title, title_size, L"A newer Loafer is installed");
    SafeStrCopy(line, line_size, L"This installer has ");
    SafeStrCat(line, line_size, g_card.version);
    SafeStrCat(line, line_size, L", an older one.");
    SafeStrCopy(g_card.button, 32, L"Open Loafer");
  } else {
    g_card.ending = kFailed;
    SafeStrCopy(title, title_size, L"Loafer couldn't be installed");
    if (!ReadString(kUIStringValue, line, static_cast<DWORD>(line_size))) {
      SafeStrCopy(line, line_size, L"Something went wrong (error ");
      AppendNumber(line, line_size, has_status && status ? status : exit_code);
      SafeStrCat(line, line_size, L").");
    }
    SafeStrCopy(g_card.button, 32, L"Close");
  }
  g_card.done_at = ::GetTickCount();
}

bool HasButton() {
  return g_card.ending != kNone && g_card.ending != kFirstInstall;
}
bool HasClose() {
  return HasButton();
}

// The card's height in DIPs for what it shows now, and its rectangles.
int LayoutHeight() {
  if (g_card.ending == kNone) {
    return 120;
  }
  const int line_h = g_card.ending == kFailed ? 38 : 20;
  if (!HasButton()) {
    return 60 + line_h + 20;
  }
  return 60 + line_h + 16 + 36 + kPad;
}
RECT ButtonRect(float scale, int margin) {
  const int line_h = g_card.ending == kFailed ? 38 : 20;
  const int top = 60 + line_h + 16;
  return {margin + Px(kPad, scale), margin + Px(top, scale),
          margin + Px(kWidth - kPad, scale), margin + Px(top + 36, scale)};
}
RECT CloseRect(float scale, int margin) {
  return {margin + Px(kWidth - kPad - 26, scale), margin + Px(23, scale),
          margin + Px(kWidth - kPad + 2, scale), margin + Px(49, scale)};
}

// --- painting ---------------------------------------------------------------

// The signed distance from (x, y) to a rounded rectangle.
float RoundRectDistance(float x,
                        float y,
                        float cx,
                        float cy,
                        float half_w,
                        float half_h,
                        float r) {
  float qx = (x < cx ? cx - x : x - cx) - (half_w - r);
  float qy = (y < cy ? cy - y : y - cy) - (half_h - r);
  const float ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
  const float inside = qx > qy ? (qx < 0 ? qx : 0) : (qy < 0 ? qy : 0);
  return SquareRoot(ox * ox + oy * oy) + inside - r;
}

void RoundRectPath(GpPath* path, float x, float y, float w, float h, float r) {
  const float d = 2 * r;
  GdipAddPathArc(path, x, y, d, d, 180, 90);
  GdipAddPathArc(path, x + w - d, y, d, d, 270, 90);
  GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0, 90);
  GdipAddPathArc(path, x, y + h - d, d, d, 90, 90);
  GdipClosePathFigure(path);
}

void FillRoundRect(GpGraphics* g,
                   DWORD argb,
                   float x,
                   float y,
                   float w,
                   float h,
                   float r) {
  GpPath* path = nullptr;
  GpBrush* brush = nullptr;
  if (GdipCreatePath(0, &path) == 0 && GdipCreateSolidFill(argb, &brush) == 0) {
    RoundRectPath(path, x, y, w, h, r);
    GdipFillPath(g, brush, path);
  }
  if (brush) {
    GdipDeleteBrush(brush);
  }
  if (path) {
    GdipDeletePath(path);
  }
}

// A Lucide icon at (x, y), |size| px, on its 24-unit grid.
enum Icon { kCircleCheck, kCircleAlert, kInfo, kX };
void PaintIcon(GpGraphics* g, Icon icon, DWORD argb, float x, float y,
              float size) {
  const float u = size / 24;
  GpPen* pen = nullptr;
  if (GdipCreatePen1(argb, 2 * u, kUnitPixel, &pen) != 0) {
    return;
  }
  GdipSetPenLineCap197819(pen, kLineCapRound, kLineCapRound, kDashCapRound);
  GdipSetPenLineJoin(pen, kLineJoinRound);
  auto line = [&](float x1, float y1, float x2, float y2) {
    GdipDrawLine(g, pen, x + x1 * u, y + y1 * u, x + x2 * u, y + y2 * u);
  };
  if (icon != kX) {
    // <circle cx="12" cy="12" r="10"/>
    GdipDrawEllipse(g, pen, x + 2 * u, y + 2 * u, 20 * u, 20 * u);
  }
  switch (icon) {
    case kCircleCheck:  // <path d="m9 12 2 2 4-4"/>
      line(9, 12, 11, 14);
      line(11, 14, 15, 10);
      break;
    case kCircleAlert:  // <line x1="12" x2="12" y1="8" y2="12"/>, the dot
      line(12, 8, 12, 12);
      line(12, 16, 12.01f, 16);
      break;
    case kInfo:  // <path d="M12 16v-4"/>, <path d="M12 8h.01"/>
      line(12, 16, 12, 12);
      line(12, 8, 12.01f, 8);
      break;
    case kX:  // <path d="M18 6 6 18"/>, <path d="m6 6 12 12"/>
      line(18, 6, 6, 18);
      line(6, 6, 18, 18);
      break;
  }
  GdipDeletePen(pen);
}

void PaintText(GpGraphics* g,
              const wchar_t* text,
              GpFontFamily* family,
              float size,
              INT style,
              DWORD argb,
              GdipRect rect,
              bool centred,
              bool wrap) {
  GpFont* font = nullptr;
  GpBrush* brush = nullptr;
  GpStringFormat* format = nullptr;
  if (family && GdipCreateFont(family, size, style, kUnitPixel, &font) == 0 &&
      GdipCreateSolidFill(argb, &brush) == 0 &&
      GdipCreateStringFormat(wrap ? 0 : kFormatNoWrap, LANG_NEUTRAL,
                             &format) == 0) {
    GdipSetStringFormatAlign(format, centred ? kAlignCenter : kAlignNear);
    GdipSetStringFormatLineAlign(format, wrap ? kAlignNear : kAlignCenter);
    GdipSetStringFormatTrimming(format, kTrimEllipsisCharacter);
    GdipDrawString(g, text, -1, font, &rect, format, brush);
  }
  if (format) {
    GdipDeleteStringFormat(format);
  }
  if (brush) {
    GdipDeleteBrush(brush);
  }
  if (font) {
    GdipDeleteFont(font);
  }
}

void DrawContents(GpGraphics* g, float s, float m) {
  GpFontFamily* regular = nullptr;
  GpFontFamily* semibold = nullptr;
  GdipCreateFontFamilyFromName(L"Segoe UI", nullptr, &regular);
  INT strong = kFontRegular;
  if (GdipCreateFontFamilyFromName(L"Segoe UI Semibold", nullptr, &semibold) !=
      0) {
    semibold = nullptr;
    strong = kFontBold;
  }
  GpFontFamily* heading = semibold ? semibold : regular;
  const float pad = kPad * s, inner = (kWidth - 2 * kPad) * s;

  if (g_card.ending == kNone) {
    // The logo and "Installing Loafer <version>".
    const int logo = Px(28, s);
    LoadLogo(logo);
    if (g_card.logo) {
      GpImage* image = nullptr;
      if (GdipCreateBitmapFromScan0(logo, logo, logo * 4,
                                    kPixelFormat32bppARGB, g_card.logo,
                                    &image) == 0) {
        GdipDrawImageRectI(g, image, static_cast<INT>(m + pad),
                           static_cast<INT>(m + pad), logo, logo);
        GdipDisposeImage(image);
      }
    }
    PaintText(g, g_card.title, heading, 15 * s, strong, kWhite,
             {m + 62 * s, m + pad, (kWidth - 62 - kPad) * s, 28 * s}, false,
             false);
    // The bar, and the step's words.
    const float bar_y = m + 68 * s, bar_h = 6 * s;
    FillRoundRect(g, kTrack, m + pad, bar_y, inner, bar_h, bar_h / 2);
    float fill = inner * g_card.shown / 100;
    if (fill > 0) {
      fill = fill < bar_h ? bar_h : fill;
      FillRoundRect(g, kBlue, m + pad, bar_y, fill, bar_h, bar_h / 2);
    }
    wchar_t step[64];
    step[0] = 0;
    SafeStrCopy(step, 64, kStages[g_card.stage].words);
    SafeStrCat(step, 64, L" ");
    AppendNumber(step, 64, static_cast<DWORD>(g_card.shown));
    SafeStrCat(step, 64, L"%");
    PaintText(g, step, regular, 12.5f * s, kFontRegular, kDimWhite,
             {m + pad, m + 82 * s, inner, 20 * s}, false, false);
  } else {
    const Icon icon = g_card.ending == kFailed  ? kCircleAlert
                      : g_card.ending == kNewer ? kInfo
                                                : kCircleCheck;
    const DWORD tint = g_card.ending == kFailed  ? kRed
                       : g_card.ending == kNewer ? kBlue
                                                 : kGreen;
    PaintIcon(g, icon, tint, m + pad, m + pad, 28 * s);
    const float title_w = (kWidth - 62 - kPad - (HasClose() ? 30 : 0)) * s;
    PaintText(g, g_card.title, heading, 15 * s, strong, kWhite,
             {m + 62 * s, m + pad, title_w, 28 * s}, false, false);
    const bool two_lines = g_card.ending == kFailed;
    PaintText(g, g_card.line, regular, 13 * s, kFontRegular, kDimWhite,
             {m + pad, m + 60 * s, inner, (two_lines ? 38 : 20) * s}, false,
             two_lines);
    if (HasButton()) {
      const RECT b = ButtonRect(s, static_cast<int>(m));
      const DWORD colour = g_card.pressed == kPrimary && g_card.hover == kPrimary
                               ? kButtonPressed
                           : g_card.hover == kPrimary ? kButtonHover
                                                      : kButton;
      FillRoundRect(g, colour, static_cast<float>(b.left),
                    static_cast<float>(b.top),
                    static_cast<float>(b.right - b.left),
                    static_cast<float>(b.bottom - b.top), 9 * s);
      PaintText(g, g_card.button, heading, 13.5f * s, strong, kWhite,
               {static_cast<float>(b.left), static_cast<float>(b.top),
                static_cast<float>(b.right - b.left),
                static_cast<float>(b.bottom - b.top)},
               true, false);
    }
    if (HasClose()) {
      const RECT c = CloseRect(s, static_cast<int>(m));
      if (g_card.hover == kClose) {
        GpBrush* brush = nullptr;
        if (GdipCreateSolidFill(kCloseHoverBg, &brush) == 0) {
          GdipFillEllipse(g, brush, static_cast<float>(c.left),
                          static_cast<float>(c.top),
                          static_cast<float>(c.right - c.left),
                          static_cast<float>(c.bottom - c.top));
          GdipDeleteBrush(brush);
        }
      }
      const float icon_px = 16 * s;
      PaintIcon(g, kX, g_card.hover == kClose ? kWhite : kCloseIdle,
               c.left + (c.right - c.left - icon_px) / 2,
               c.top + (c.bottom - c.top - icon_px) / 2, icon_px);
    }
  }
  if (semibold) {
    GdipDeleteFontFamily(semibold);
  }
  if (regular) {
    GdipDeleteFontFamily(regular);
  }
}

// Paints the card and its shadow into the layered window, keeping its top
// and its centre where they are.
void Paint() {
  HWND hwnd = g_card.hwnd;
  const float s = g_card.dpi / 96.0f;
  const int margin = Px(kMargin, s);
  const int card_w = Px(kWidth, s);
  g_card.height_dip = LayoutHeight();
  const int card_h = Px(static_cast<float>(g_card.height_dip), s);
  const int w = card_w + 2 * margin, h = card_h + 2 * margin;

  BITMAPINFO bmi = {};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = w;
  bmi.bmiHeader.biHeight = -h;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HDC screen = ::GetDC(nullptr);
  HDC memory = ::CreateCompatibleDC(screen);
  HBITMAP dib =
      ::CreateDIBSection(screen, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!dib || !bits) {
    ::DeleteDC(memory);
    ::ReleaseDC(nullptr, screen);
    return;
  }
  HGDIOBJ old = ::SelectObject(memory, dib);

  // The shadow: black, premultiplied, fading out over the blur below the
  // card, which then covers its middle.
  DWORD* px = static_cast<DWORD*>(bits);
  const float r = kRadius * s, blur = kShadowBlur * s;
  const float cx = w / 2.0f, cy = h / 2.0f + kShadowDrop * s;
  const float half_w = card_w / 2.0f, half_h = card_h / 2.0f;
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const float d =
          RoundRectDistance(x + 0.5f, y + 0.5f, cx, cy, half_w, half_h, r);
      float t = d <= 0 ? 0 : d / blur;
      t = t > 1 ? 1 : t;
      const float a = 0.30f * (1 - t) * (1 - t) * (1 - t);
      px[y * w + x] = static_cast<DWORD>(a * 255 + 0.5f) << 24;
    }
  }

  GpImage* bitmap = nullptr;
  GpGraphics* g = nullptr;
  if (GdipCreateBitmapFromScan0(w, h, w * 4, kPixelFormat32bppPARGB,
                                static_cast<BYTE*>(bits), &bitmap) == 0 &&
      GdipGetImageGraphicsContext(bitmap, &g) == 0) {
    GdipSetSmoothingMode(g, kSmoothingAntiAlias);
    GdipSetPixelOffsetMode(g, kPixelOffsetHalf);
    GdipSetTextRenderingHint(g, kTextAntiAliasGridFit);
    GdipSetInterpolationMode(g, kInterpolationHighQualityBicubic);
    FillRoundRect(g, kNavy, static_cast<float>(margin),
                  static_cast<float>(margin), static_cast<float>(card_w),
                  static_cast<float>(card_h), r);
    DrawContents(g, s, static_cast<float>(margin));
  }
  if (g) {
    GdipDeleteGraphics(g);
  }
  if (bitmap) {
    GdipDisposeImage(bitmap);
  }
  ::GdiFlush();

  RECT now = {};
  ::GetWindowRect(hwnd, &now);
  POINT pos = {now.left + (now.right - now.left - w) / 2, now.top};
  SIZE size = {w, h};
  POINT origin = {0, 0};
  BLENDFUNCTION blend = {AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
  ::UpdateLayeredWindow(hwnd, screen, &pos, &size, memory, &origin, 0, &blend,
                        ULW_ALPHA);
  ::SelectObject(memory, old);
  ::DeleteObject(dib);
  ::DeleteDC(memory);
  ::ReleaseDC(nullptr, screen);
}

// The window's text says what the card says, for screen readers, the
// taskbar and the checks.
void UpdateWindowText() {
  wchar_t text[160];
  SafeStrCopy(text, 160, L"Loafer Setup: ");
  SafeStrCat(text, 160, g_card.title);
  if (g_card.ending == kNone) {
    SafeStrCat(text, 160, L", ");
    SafeStrCat(text, 160, kStages[g_card.stage].words);
    SafeStrCat(text, 160, L" ");
    AppendNumber(text, 160, static_cast<DWORD>(g_card.shown));
    SafeStrCat(text, 160, L"%");
  } else {
    SafeStrCat(text, 160, L". ");
    SafeStrCat(text, 160, g_card.line);
  }
  if (::lstrcmpW(text, g_card.window_text) != 0) {
    SafeStrCopy(g_card.window_text, 160, text);
    ::SetWindowTextW(g_card.hwnd, text);
  }
}

// --- acting -----------------------------------------------------------------

void LaunchLoafer(bool restart) {
  wchar_t command[MAX_PATH * 2 + 40];
  command[0] = 0;
  if (!restart && g_card.launch[0]) {
    SafeStrCopy(command, sizeof(command) / sizeof(wchar_t), g_card.launch);
  } else {
    wchar_t root[MAX_PATH];
    const DWORD n = ::GetEnvironmentVariableW(
        g_card.system_level ? L"ProgramFiles" : L"LOCALAPPDATA", root,
        MAX_PATH);
    if (!n || n >= MAX_PATH) {
      return;
    }
    const size_t size = sizeof(command) / sizeof(wchar_t);
    SafeStrCopy(command, size, L"\"");
    SafeStrCat(command, size, root);
    SafeStrCat(command, size, kExeUnderRoot);
    SafeStrCat(command, size, L"\"");
    if (restart) {
      SafeStrCat(command, size, kRestartSwitch);
    }
  }
  STARTUPINFOW si = {sizeof(si)};
  PROCESS_INFORMATION pi = {};
  if (::CreateProcessW(nullptr, command, nullptr, nullptr, FALSE, 0, nullptr,
                       nullptr, &si, &pi)) {
    ::CloseHandle(pi.hThread);
    ::CloseHandle(pi.hProcess);
  }
}

void Activate(Target target) {
  if (target == kPrimary && HasButton()) {
    if (g_card.ending == kOpen || g_card.ending == kNewer) {
      LaunchLoafer(false);
    } else if (g_card.ending == kRestart) {
      LaunchLoafer(true);
    }
    ::DestroyWindow(g_card.hwnd);
  } else if (target == kClose && HasClose()) {
    ::DestroyWindow(g_card.hwnd);
  }
}

Target HitTest(POINT client) {
  if (g_card.ending == kNone) {
    return kNothing;
  }
  const float s = g_card.dpi / 96.0f;
  const int margin = Px(kMargin, s);
  if (HasButton()) {
    const RECT b = ButtonRect(s, margin);
    if (::PtInRect(&b, client)) {
      return kPrimary;
    }
  }
  if (HasClose()) {
    const RECT c = CloseRect(s, margin);
    if (::PtInRect(&c, client)) {
      return kClose;
    }
  }
  return kNothing;
}

void SetHover(Target hover) {
  if (g_card.hover != hover) {
    g_card.hover = hover;
    Paint();
  }
}

// At the end, the card comes to the front: a window opened while it worked
// (Loafer's own, starting) may have covered it, and its button is what's
// left to press. Above every other window and back, so it isn't left always
// on top; Windows may still keep the focus elsewhere, so the taskbar button
// flashes too.
void BringForward() {
  const UINT flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
  ::SetWindowPos(g_card.hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
  ::SetWindowPos(g_card.hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
  if (!::SetForegroundWindow(g_card.hwnd)) {
    FLASHWINFO flash = {sizeof(flash), g_card.hwnd, FLASHW_TRAY | FLASHW_TIMERNOFG,
                        0, 0};
    ::FlashWindowEx(&flash);
  }
}

void Tick() {
  const LONG phase = ::InterlockedCompareExchange(&g_card.phase, 0, 0);
  const float before = g_card.shown;
  const Ending ending_before = g_card.ending;
  const int stage_before = g_card.stage;
  if (phase == kDone) {
    if (g_card.ending == kNone) {
      g_card.shown = 100;
      ResolveEnding();
      BringForward();
    } else if (g_card.ending == kFirstInstall &&
               ::GetTickCount() - g_card.done_at > 2500) {
      ::DestroyWindow(g_card.hwnd);
      return;
    }
  } else {
    if (phase == kSetup && ++g_card.frames % 3 == 0) {
      DWORD progress = 0;
      if (ReadDword(kProgressValue, &progress)) {
        const int stage = StageFromProgress(progress);
        if (stage > g_card.stage) {
          g_card.stage = stage;
        }
      }
    }
    // Into the stage's share, then creeping on through it.
    const StageSpan& span = kStages[g_card.stage];
    if (g_card.shown < span.low) {
      g_card.shown = span.low;
    }
    g_card.shown +=
        (span.high - 0.5f - g_card.shown) * (kTickMs / 1000.0f) / span.pace;
  }
  if (static_cast<int>(before) != static_cast<int>(g_card.shown) ||
      g_card.ending != ending_before || g_card.stage != stage_before ||
      (g_card.ending == kNone && before != g_card.shown)) {
    Paint();
    UpdateWindowText();
  }
}

LRESULT CALLBACK WindowProc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
  switch (message) {
    case WM_TIMER:
      Tick();
      return 0;
    case WM_NCHITTEST: {
      POINT p = {static_cast<short>(LOWORD(lp)), static_cast<short>(HIWORD(lp))};
      ::ScreenToClient(hwnd, &p);
      // The card moves by any spot but its buttons.
      return HitTest(p) != kNothing ? HTCLIENT : HTCAPTION;
    }
    case WM_MOUSEMOVE: {
      TRACKMOUSEEVENT track = {sizeof(track), TME_LEAVE, hwnd, 0};
      ::TrackMouseEvent(&track);
      POINT p = {static_cast<short>(LOWORD(lp)), static_cast<short>(HIWORD(lp))};
      SetHover(HitTest(p));
      return 0;
    }
    case WM_MOUSELEAVE:
      SetHover(kNothing);
      return 0;
    case WM_SETCURSOR:
      if (g_card.hover != kNothing) {
        ::SetCursor(::LoadCursorW(nullptr, IDC_HAND));
        return TRUE;
      }
      break;
    case WM_LBUTTONDOWN:
      g_card.pressed = g_card.hover;
      ::SetCapture(hwnd);
      Paint();
      return 0;
    case WM_LBUTTONUP: {
      ::ReleaseCapture();
      POINT p = {static_cast<short>(LOWORD(lp)), static_cast<short>(HIWORD(lp))};
      const Target pressed = g_card.pressed;
      g_card.pressed = kNothing;
      if (pressed != kNothing && HitTest(p) == pressed) {
        Activate(pressed);
      } else if (::IsWindow(hwnd)) {
        Paint();
      }
      return 0;
    }
    case WM_KEYDOWN:
      if (wp == VK_RETURN || wp == VK_SPACE) {
        Activate(kPrimary);
      } else if (wp == VK_ESCAPE) {
        Activate(kClose);
      }
      return 0;
    case WM_CLOSE:
      // Alt+F4 or the taskbar: only once the install is over.
      if (g_card.ending != kNone && g_card.ending != kFirstInstall) {
        ::DestroyWindow(hwnd);
      }
      return 0;
    case WM_DPICHANGED: {
      g_card.dpi = HIWORD(wp);
      const RECT* suggested = reinterpret_cast<const RECT*>(lp);
      ::SetWindowPos(hwnd, nullptr, suggested->left, suggested->top, 0, 0,
                     SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
      Paint();
      return 0;
    }
    case WM_DESTROY:
      ::PostQuitMessage(0);
      return 0;
  }
  return ::DefWindowProcW(hwnd, message, wp, lp);
}

UINT WindowDpi(HWND hwnd) {
  using GetDpiForWindowFn = UINT(WINAPI*)(HWND);
  HMODULE user32 = ::GetModuleHandleW(L"user32.dll");
  auto get_dpi = user32 ? reinterpret_cast<GetDpiForWindowFn>(
                              ::GetProcAddress(user32, "GetDpiForWindow"))
                        : nullptr;
  UINT dpi = get_dpi ? get_dpi(hwnd) : 0;
  if (!dpi) {
    HDC dc = ::GetDC(nullptr);
    dpi = static_cast<UINT>(::GetDeviceCaps(dc, LOGPIXELSX));
    ::ReleaseDC(nullptr, dc);
  }
  return dpi ? dpi : 96;
}

DWORD WINAPI CardThread(void*) {
  // Sharp at any scale: this thread's windows are per-monitor DPI aware.
  using SetContextFn = HANDLE(WINAPI*)(HANDLE);
  HMODULE user32 = ::GetModuleHandleW(L"user32.dll");
  if (auto set_context = user32 ? reinterpret_cast<SetContextFn>(::GetProcAddress(
                                      user32, "SetThreadDpiAwarenessContext"))
                                : nullptr) {
    set_context(reinterpret_cast<HANDLE>(-4));  // PER_MONITOR_AWARE_V2
  }
  GdipStartupInput input = {1, nullptr, FALSE, FALSE};
  if (GdiplusStartup(&g_card.gdiplus, &input, nullptr) != 0) {
    return 0;
  }
  ReadVersion();
  SafeStrCopy(g_card.title, 96, L"Installing Loafer ");
  SafeStrCat(g_card.title, 96, g_card.version);

  WNDCLASSEXW wc = {sizeof(wc)};
  wc.lpfnWndProc = WindowProc;
  wc.hInstance = g_card.module;
  wc.hCursor = ::LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWindowClass;
  wc.hIcon = static_cast<HICON>(::LoadImageW(
      g_card.module, MAKEINTRESOURCEW(IDI_MINI_INSTALLER), IMAGE_ICON,
      ::GetSystemMetrics(SM_CXICON), ::GetSystemMetrics(SM_CYICON), 0));
  wc.hIconSm = static_cast<HICON>(::LoadImageW(
      g_card.module, MAKEINTRESOURCEW(IDI_MINI_INSTALLER), IMAGE_ICON,
      ::GetSystemMetrics(SM_CXSMICON), ::GetSystemMetrics(SM_CYSMICON), 0));
  ::RegisterClassExW(&wc);

  // On the monitor under the pointer, in the middle of its work area: made
  // tiny there first, for that monitor's DPI.
  POINT cursor = {};
  ::GetCursorPos(&cursor);
  MONITORINFO monitor = {sizeof(monitor)};
  ::GetMonitorInfoW(::MonitorFromPoint(cursor, MONITOR_DEFAULTTOPRIMARY),
                    &monitor);
  const RECT& work = monitor.rcWork;
  g_card.hwnd = ::CreateWindowExW(
      WS_EX_LAYERED | WS_EX_APPWINDOW, kWindowClass, L"Loafer Setup",
      WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX, (work.left + work.right) / 2,
      (work.top + work.bottom) / 2, 1, 1, nullptr, nullptr, g_card.module,
      nullptr);
  if (!g_card.hwnd) {
    GdiplusShutdown(g_card.gdiplus);
    return 0;
  }
  g_card.dpi = WindowDpi(g_card.hwnd);
  const float s = g_card.dpi / 96.0f;
  const int w = Px(kWidth + 2 * kMargin, s), h = Px(120 + 2 * kMargin, s);
  ::SetWindowPos(g_card.hwnd, nullptr, (work.left + work.right - w) / 2,
                 (work.top + work.bottom - h) / 2, w, h,
                 SWP_NOZORDER | SWP_NOACTIVATE);
  Paint();
  UpdateWindowText();
  ::ShowWindow(g_card.hwnd, SW_SHOW);
  ::SetForegroundWindow(g_card.hwnd);
  ::SetTimer(g_card.hwnd, 1, kTickMs, nullptr);

  MSG msg;
  while (::GetMessageW(&msg, nullptr, 0, 0) > 0) {
    ::TranslateMessage(&msg);
    ::DispatchMessageW(&msg);
  }
  g_card.hwnd = nullptr;
  if (g_card.logo) {
    ::HeapFree(::GetProcessHeap(), 0, g_card.logo);
    g_card.logo = nullptr;
  }
  GdiplusShutdown(g_card.gdiplus);
  return 0;
}

}  // namespace

void Show(HMODULE module, const wchar_t* command_line, bool system_level) {
  if (g_card.thread || AsksForSilence(command_line)) {
    return;
  }
  g_card.module = module;
  g_card.system_level = system_level;
  g_card.thread = ::CreateThread(nullptr, 0, CardThread, nullptr, 0, nullptr);
}

void SetupStarting() {
  if (!g_card.thread) {
    return;
  }
  // An earlier run's results would read as this one's.
  HKEY key = nullptr;
  if (::RegOpenKeyExW(Root(), kStateKey, 0, KEY_SET_VALUE | KEY_WOW64_32KEY,
                      &key) == ERROR_SUCCESS) {
    const wchar_t* const names[] = {kProgressValue, kErrorValue, kResultValue,
                                    kUIStringValue, kLaunchValue};
    for (const wchar_t* name : names) {
      ::RegDeleteValueW(key, name);
    }
    ::RegCloseKey(key);
  }
  ::InterlockedExchange(&g_card.phase, kSetup);
}

void Finish(DWORD exit_code) {
  if (!g_card.thread) {
    return;
  }
  ::InterlockedExchange(&g_card.exit_code, static_cast<LONG>(exit_code));
  ::InterlockedExchange(&g_card.phase, kDone);
}

void WaitUntilClosed() {
  if (!g_card.thread) {
    return;
  }
  ::WaitForSingleObject(g_card.thread, INFINITE);
  ::CloseHandle(g_card.thread);
  g_card.thread = nullptr;
}

}  // namespace loafer_card
}  // namespace mini_installer
