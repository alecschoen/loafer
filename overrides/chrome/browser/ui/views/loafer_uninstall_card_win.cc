// Loafer (LOAF-496): the uninstall card. See loafer_uninstall_card_win.h.
//
// The look is the maintainer's pick (option B, 2026-12-14): the installer
// card's (LOAF-512, mini_installer/loafer_setup_card.cc) -- navy #1e2b4a,
// 14 px corners and its shadow, Segoe UI, Lucide's strokes -- drawn the same
// way, with GDI+'s flat API onto a layered window's own pixels at the
// monitor's DPI. The installer card links no C runtime and this one lives
// in chrome.dll, so the two share the look's values rather than code.
//
// What it says: a trash can and "Uninstall Loafer?"; "Your spaces, tabs and
// settings stay on this computer, so installing Loafer again picks up where
// you left off."; a box, "Also delete them"; Cancel and Uninstall side by
// side. Uninstall has the focus; Tab moves it, with a ring once the keyboard
// is used; Space and Enter press, Esc and Alt+F4 cancel. The card moves by
// any spot but its controls. Its window text says what it shows, for screen
// readers and the checks: "Uninstall Loafer? Also delete them: off".

#ifdef UNSAFE_BUFFERS_BUILD
#pragma allow_unsafe_buffers
#endif

#include "chrome/browser/ui/views/loafer_uninstall_card_win.h"

#include <windows.h>

#include <shellapi.h>

#include <cmath>
#include <string>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr_exclusion.h"
#include "base/run_loop.h"
#include "base/win/current_module.h"
#include "chrome/common/chrome_result_codes.h"
#include "content/public/common/result_codes.h"

// GDI+'s flat API, as gdiplusflat.h declares it (as the installer card
// does); gdiplus.lib is linked by the source set.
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
struct LoaferGdipRect {
  float x, y, width, height;
};
struct LoaferGdipStartupInput {
  UINT32 version;
  void* debug_event_callback;
  BOOL suppress_background_thread;
  BOOL suppress_external_codecs;
};
int WINAPI GdiplusStartup(ULONG_PTR* token,
                          const LoaferGdipStartupInput* input,
                          void* output);
void WINAPI GdiplusShutdown(ULONG_PTR token);
int WINAPI GdipCreateBitmapFromScan0(INT width,
                                     INT height,
                                     INT stride,
                                     INT format,
                                     BYTE* scan0,
                                     GpImage** bitmap);
int WINAPI GdipGetImageGraphicsContext(GpImage* image, GpGraphics** graphics);
int WINAPI GdipCreateFromHDC(HDC hdc, GpGraphics** graphics);
int WINAPI GdipDeleteGraphics(GpGraphics* graphics);
int WINAPI GdipDisposeImage(GpImage* image);
int WINAPI GdipSetSmoothingMode(GpGraphics* graphics, INT mode);
int WINAPI GdipSetPixelOffsetMode(GpGraphics* graphics, INT mode);
int WINAPI GdipSetTextRenderingHint(GpGraphics* graphics, INT hint);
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
int WINAPI GdipAddPathLine(GpPath* path, float x1, float y1, float x2, float y2);
int WINAPI GdipAddPathBezier(GpPath* path,
                             float x1,
                             float y1,
                             float x2,
                             float y2,
                             float x3,
                             float y3,
                             float x4,
                             float y4);
int WINAPI GdipStartPathFigure(GpPath* path);
int WINAPI GdipClosePathFigure(GpPath* path);
int WINAPI GdipFillPath(GpGraphics* graphics, GpBrush* brush, GpPath* path);
int WINAPI GdipDrawPath(GpGraphics* graphics, GpPen* pen, GpPath* path);
int WINAPI GdipCreatePen1(DWORD argb, float width, INT unit, GpPen** pen);
int WINAPI GdipDeletePen(GpPen* pen);
int WINAPI GdipSetPenLineCap197819(GpPen* pen, INT start, INT end, INT dash);
int WINAPI GdipSetPenLineJoin(GpPen* pen, INT join);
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
                          const LoaferGdipRect* layout,
                          const GpStringFormat* format,
                          const GpBrush* brush);
int WINAPI GdipMeasureString(GpGraphics* graphics,
                             const WCHAR* text,
                             INT length,
                             const GpFont* font,
                             const LoaferGdipRect* layout,
                             const GpStringFormat* format,
                             LoaferGdipRect* bounds,
                             INT* codepoints_fitted,
                             INT* lines_filled);
}  // extern "C"

namespace loafer {
namespace {

// GDI+'s enums.
constexpr INT kPixelFormat32bppPARGB = 0x000E200B;
constexpr INT kSmoothingAntiAlias = 4;
constexpr INT kPixelOffsetHalf = 4;
constexpr INT kTextAntiAliasGridFit = 3;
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

constexpr wchar_t kWindowClass[] = L"LoaferUninstallCard";
constexpr wchar_t kTitle[] = L"Uninstall Loafer?";
constexpr wchar_t kLine[] =
    L"Your spaces, tabs and settings stay on this computer, so installing "
    L"Loafer again picks up where you left off.";
constexpr wchar_t kCheckLabel[] = L"Also delete them";
constexpr wchar_t kCancelLabel[] = L"Cancel";
constexpr wchar_t kUninstallLabel[] = L"Uninstall";

// The installer card's colours, ARGB (loafer_setup_card.cc).
constexpr DWORD kNavy = 0xFF1E2B4A;
constexpr DWORD kWhite = 0xFFFFFFFF;
constexpr DWORD kDimWhite = 0xBFFFFFFF;
constexpr DWORD kBlue = 0xFF8FB3FF;
constexpr DWORD kButton = 0xFF5B8DEF;
constexpr DWORD kButtonHover = 0xFF6F9BF2;
constexpr DWORD kButtonPressed = 0xFF4F80E0;
// Cancel, and the box: the card's own white, faint.
constexpr DWORD kQuiet = 0x1AFFFFFF;
constexpr DWORD kQuietHover = 0x29FFFFFF;
constexpr DWORD kQuietPressed = 0x14FFFFFF;
constexpr DWORD kBoxEdge = 0xFF8FA3BD;

// The installer card's layout, in DIPs.
constexpr int kWidth = 360;
constexpr int kPad = 22;
constexpr int kRadius = 14;
constexpr int kMargin = 32;     // room for the shadow, all round
constexpr int kShadowDrop = 8;  // the shadow's offset down
constexpr int kShadowBlur = 24;
// This card's rows.
constexpr int kLineTop = 60;
constexpr int kBox = 16;
constexpr int kButtonH = 36;
constexpr int kButtonGap = 10;

enum Target { kNothing = 0, kCheck, kCancel, kUninstall };

struct Card {
  HWND hwnd = nullptr;
  UINT dpi = 96;
  bool checked = false;
  Target hover = kNothing;
  Target pressed = kNothing;
  Target focus = kUninstall;
  bool focus_ring = false;  // shown once the keyboard is used
  int line_h = 40;          // the line's height in DIPs, as measured
  int check_w = 140;        // the box and its label, in DIPs
  int result = CHROME_RESULT_CODE_UNINSTALL_USER_CANCEL;
  std::wstring window_text;
  base::OnceClosure quit;
};
Card* g_card = nullptr;

int Px(float dip, float scale) {
  return static_cast<int>(std::lround(dip * scale));
}

// --- layout, in DIPs from the card's top left ------------------------------

int CheckTop() {
  return kLineTop + g_card->line_h + 14;
}
int ButtonsTop() {
  return CheckTop() + 20 + 18;
}
int LayoutHeight() {
  return ButtonsTop() + kButtonH + kPad;
}
RECT DipRect(float scale, int margin, int l, int t, int r, int b) {
  return {margin + Px(l, scale), margin + Px(t, scale), margin + Px(r, scale),
          margin + Px(b, scale)};
}
RECT TargetRect(Target target, float scale, int margin) {
  const int half = (kWidth - 2 * kPad - kButtonGap) / 2;
  switch (target) {
    case kCheck:
      return DipRect(scale, margin, kPad - 4, CheckTop() - 4,
                     kPad + g_card->check_w + 4, CheckTop() + 24);
    case kCancel:
      return DipRect(scale, margin, kPad, ButtonsTop(), kPad + half,
                     ButtonsTop() + kButtonH);
    case kUninstall:
      return DipRect(scale, margin, kWidth - kPad - half, ButtonsTop(),
                     kWidth - kPad, ButtonsTop() + kButtonH);
    case kNothing:
      break;
  }
  return {};
}

// --- painting ---------------------------------------------------------------

float RoundRectDistance(float x,
                        float y,
                        float cx,
                        float cy,
                        float half_w,
                        float half_h,
                        float r) {
  const float qx = std::fabs(x - cx) - (half_w - r);
  const float qy = std::fabs(y - cy) - (half_h - r);
  const float ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
  const float inside = qx > qy ? (qx < 0 ? qx : 0) : (qy < 0 ? qy : 0);
  return std::sqrt(ox * ox + oy * oy) + inside - r;
}

void RoundRectPath(GpPath* path, float x, float y, float w, float h, float r) {
  const float d = 2 * r;
  GdipAddPathArc(path, x, y, d, d, 180, 90);
  GdipAddPathArc(path, x + w - d, y, d, d, 270, 90);
  GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0, 90);
  GdipAddPathArc(path, x, y + h - d, d, d, 90, 90);
  GdipClosePathFigure(path);
}

void FillRoundRect(GpGraphics* g, DWORD argb, RECT rect, float r) {
  GpPath* path = nullptr;
  GpBrush* brush = nullptr;
  if (GdipCreatePath(0, &path) == 0 && GdipCreateSolidFill(argb, &brush) == 0) {
    RoundRectPath(path, static_cast<float>(rect.left),
                  static_cast<float>(rect.top),
                  static_cast<float>(rect.right - rect.left),
                  static_cast<float>(rect.bottom - rect.top), r);
    GdipFillPath(g, brush, path);
  }
  if (brush) {
    GdipDeleteBrush(brush);
  }
  if (path) {
    GdipDeletePath(path);
  }
}

void StrokeRoundRect(GpGraphics* g,
                     DWORD argb,
                     float width,
                     float x,
                     float y,
                     float w,
                     float h,
                     float r) {
  GpPath* path = nullptr;
  GpPen* pen = nullptr;
  if (GdipCreatePath(0, &path) == 0 &&
      GdipCreatePen1(argb, width, kUnitPixel, &pen) == 0) {
    RoundRectPath(path, x, y, w, h, r);
    GdipDrawPath(g, pen, path);
  }
  if (pen) {
    GdipDeletePen(pen);
  }
  if (path) {
    GdipDeletePath(path);
  }
}

GpPen* LucidePen(DWORD argb, float width) {
  GpPen* pen = nullptr;
  if (GdipCreatePen1(argb, width, kUnitPixel, &pen) != 0) {
    return nullptr;
  }
  GdipSetPenLineCap197819(pen, kLineCapRound, kLineCapRound, kDashCapRound);
  GdipSetPenLineJoin(pen, kLineJoinRound);
  return pen;
}

// Lucide's trash (lucide-static 1.47.0, as gen-space-icons.py pins it) at
// (x, y), |size| px, on its 24-unit grid: <path d="M3 6h18"/>, <path d="M19
// 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>, <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2
// 1 2 2v2"/>.
void PaintTrash(GpGraphics* g, DWORD argb, float x, float y, float size) {
  const float u = size / 24;
  GpPen* pen = LucidePen(argb, 2 * u);
  GpPath* path = nullptr;
  if (!pen || GdipCreatePath(0, &path) != 0) {
    if (pen) {
      GdipDeletePen(pen);
    }
    return;
  }
  auto px = [&](float v, float origin) { return origin + v * u; };
  auto line = [&](float x1, float y1, float x2, float y2) {
    GdipAddPathLine(path, px(x1, x), px(y1, y), px(x2, x), px(y2, y));
  };
  auto curve = [&](float x1, float y1, float x2, float y2, float x3, float y3,
                   float x4, float y4) {
    GdipAddPathBezier(path, px(x1, x), px(y1, y), px(x2, x), px(y2, y),
                      px(x3, x), px(y3, y), px(x4, x), px(y4, y));
  };
  line(3, 6, 21, 6);
  GdipStartPathFigure(path);
  line(19, 6, 19, 20);
  curve(19, 20, 19, 21, 18, 22, 17, 22);
  line(17, 22, 7, 22);
  curve(7, 22, 6, 22, 5, 21, 5, 20);
  line(5, 20, 5, 6);
  GdipStartPathFigure(path);
  line(8, 6, 8, 4);
  curve(8, 4, 8, 3, 9, 2, 10, 2);
  line(10, 2, 14, 2);
  curve(14, 2, 15, 2, 16, 3, 16, 4);
  line(16, 4, 16, 6);
  GdipDrawPath(g, pen, path);
  GdipDeletePath(path);
  GdipDeletePen(pen);
}

// Lucide's check, <path d="M20 6 9 17l-5-5"/>, inside the box.
void PaintTick(GpGraphics* g, DWORD argb, float x, float y, float size) {
  const float u = size / 24;
  GpPen* pen = LucidePen(argb, 3 * u);
  if (!pen) {
    return;
  }
  GdipDrawLine(g, pen, x + 20 * u, y + 6 * u, x + 9 * u, y + 17 * u);
  GdipDrawLine(g, pen, x + 9 * u, y + 17 * u, x + 4 * u, y + 12 * u);
  GdipDeletePen(pen);
}

struct Fonts {
  // GDI+'s own handles, filled in through its out-parameters.
  RAW_PTR_EXCLUSION GpFontFamily* regular = nullptr;
  RAW_PTR_EXCLUSION GpFontFamily* semibold = nullptr;
  INT strong = kFontRegular;
  Fonts() {
    GdipCreateFontFamilyFromName(L"Segoe UI", nullptr, &regular);
    if (GdipCreateFontFamilyFromName(L"Segoe UI Semibold", nullptr,
                                     &semibold) != 0) {
      semibold = nullptr;
      strong = kFontBold;
    }
  }
  ~Fonts() {
    if (semibold) {
      GdipDeleteFontFamily(semibold);
    }
    if (regular) {
      GdipDeleteFontFamily(regular);
    }
  }
  GpFontFamily* heading() const { return semibold ? semibold : regular; }
};

// Draws |text| in |rect|, or with |measure| only measures it: its height,
// wrapped to the rect's width, or its width on one line.
float Text(GpGraphics* g,
           const wchar_t* text,
           GpFontFamily* family,
           float size,
           INT style,
           DWORD argb,
           LoaferGdipRect rect,
           bool centred,
           bool wrap,
           bool measure = false) {
  float measured = 0;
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
    if (measure) {
      LoaferGdipRect bounds = {};
      if (GdipMeasureString(g, text, -1, font, &rect, format, &bounds, nullptr,
                            nullptr) == 0) {
        measured = wrap ? bounds.height : bounds.width;
      }
    } else {
      GdipDrawString(g, text, -1, font, &rect, format, brush);
    }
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
  return measured;
}

// The line's height and the box's label's width, as this monitor's Segoe UI
// sets them.
void Measure(const Fonts& fonts, float s) {
  HDC screen = ::GetDC(nullptr);
  GpGraphics* g = nullptr;
  if (GdipCreateFromHDC(screen, &g) == 0) {
    GdipSetTextRenderingHint(g, kTextAntiAliasGridFit);
    const float inner = (kWidth - 2 * kPad) * s;
    const float line =
        Text(g, kLine, fonts.regular, 13 * s, kFontRegular, kDimWhite,
             {0, 0, inner, 1000 * s}, false, true, true);
    if (line > 0) {
      g_card->line_h = static_cast<int>(std::ceil(line / s)) + 2;
    }
    const float label =
        Text(g, kCheckLabel, fonts.regular, 13 * s, kFontRegular, kWhite,
             {0, 0, inner, 20 * s}, false, false, true);
    if (label > 0) {
      g_card->check_w = kBox + 8 + static_cast<int>(std::ceil(label / s));
    }
    GdipDeleteGraphics(g);
  }
  ::ReleaseDC(nullptr, screen);
}

void PaintButton(GpGraphics* g,
                 const Fonts& fonts,
                 Target target,
                 const wchar_t* label,
                 float s,
                 int m) {
  const RECT b = TargetRect(target, s, m);
  const bool primary = target == kUninstall;
  const bool hover = g_card->hover == target;
  const bool pressed = hover && g_card->pressed == target;
  const DWORD colour = primary ? (pressed  ? kButtonPressed
                                  : hover ? kButtonHover
                                          : kButton)
                               : (pressed  ? kQuietPressed
                                  : hover ? kQuietHover
                                          : kQuiet);
  FillRoundRect(g, colour, b, 9 * s);
  Text(g, label, fonts.heading(), 13.5f * s, fonts.strong, kWhite,
       {static_cast<float>(b.left), static_cast<float>(b.top),
        static_cast<float>(b.right - b.left),
        static_cast<float>(b.bottom - b.top)},
       true, false);
}

void DrawContents(GpGraphics* g, const Fonts& fonts, float s, int m) {
  const float pad = kPad * s, inner = (kWidth - 2 * kPad) * s;
  PaintTrash(g, kWhite, m + pad, m + pad, 28 * s);
  Text(g, kTitle, fonts.heading(), 15 * s, fonts.strong, kWhite,
       {m + 62 * s, m + pad, (kWidth - 62 - kPad) * s, 28 * s}, false, false);
  Text(g, kLine, fonts.regular, 13 * s, kFontRegular, kDimWhite,
       {m + pad, m + kLineTop * s, inner, (g_card->line_h + 4) * s}, false,
       true);

  // The box and its label.
  const float box_x = m + pad, box_y = m + (CheckTop() + 2) * s;
  const float box = kBox * s;
  const bool box_hover = g_card->hover == kCheck;
  if (g_card->checked) {
    FillRoundRect(g, box_hover ? kButtonHover : kButton,
                  {static_cast<LONG>(box_x), static_cast<LONG>(box_y),
                   static_cast<LONG>(box_x + box), static_cast<LONG>(box_y + box)},
                  4 * s);
    PaintTick(g, kWhite, box_x + 1 * s, box_y + 1 * s, 14 * s);
  } else {
    if (box_hover) {
      FillRoundRect(g, kQuietHover,
                    {static_cast<LONG>(box_x), static_cast<LONG>(box_y),
                     static_cast<LONG>(box_x + box),
                     static_cast<LONG>(box_y + box)},
                    4 * s);
    }
    StrokeRoundRect(g, kBoxEdge, 1.5f * s, box_x + 0.75f * s,
                    box_y + 0.75f * s, box - 1.5f * s, box - 1.5f * s, 4 * s);
  }
  Text(g, kCheckLabel, fonts.regular, 13 * s, kFontRegular, kWhite,
       {box_x + (kBox + 8) * s, m + CheckTop() * s,
        (kWidth - 2 * kPad - kBox - 8) * s, 20 * s},
       false, false);

  PaintButton(g, fonts, kCancel, kCancelLabel, s, m);
  PaintButton(g, fonts, kUninstall, kUninstallLabel, s, m);

  // The keyboard's focus: a ring around what it's on.
  if (g_card->focus_ring) {
    const RECT f = TargetRect(g_card->focus, s, m);
    const float out = (g_card->focus == kCheck ? 0 : 3) * s;
    StrokeRoundRect(g, kBlue, 2 * s, f.left - out, f.top - out,
                    f.right - f.left + 2 * out, f.bottom - f.top + 2 * out,
                    (g_card->focus == kCheck ? 6 : 11) * s);
  }
}

// Paints the card and its shadow into the layered window, keeping its
// centre where it is.
void Paint() {
  HWND hwnd = g_card->hwnd;
  const float s = g_card->dpi / 96.0f;
  Fonts fonts;
  Measure(fonts, s);
  const int margin = Px(kMargin, s);
  const int card_w = Px(kWidth, s);
  const int card_h = Px(static_cast<float>(LayoutHeight()), s);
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

  // The shadow, as the installer card's: black, premultiplied, fading out
  // over the blur below the card, which then covers its middle.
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
    FillRoundRect(g, kNavy, {margin, margin, margin + card_w, margin + card_h},
                  r);
    DrawContents(g, fonts, s, margin);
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
  POINT pos = {now.left + (now.right - now.left - w) / 2,
               now.top + (now.bottom - now.top - h) / 2};
  SIZE size = {w, h};
  POINT origin = {0, 0};
  BLENDFUNCTION blend = {AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
  ::UpdateLayeredWindow(hwnd, screen, &pos, &size, memory, &origin, 0, &blend,
                        ULW_ALPHA);
  ::SelectObject(memory, old);
  ::DeleteObject(dib);
  ::DeleteDC(memory);
  ::ReleaseDC(nullptr, screen);

  std::wstring text = std::wstring(kTitle) + L" " + kCheckLabel + L": " +
                      (g_card->checked ? L"on" : L"off");
  if (text != g_card->window_text) {
    g_card->window_text = text;
    ::SetWindowTextW(hwnd, text.c_str());
  }
}

// --- acting -----------------------------------------------------------------

void Activate(Target target) {
  switch (target) {
    case kCheck:
      g_card->checked = !g_card->checked;
      Paint();
      return;
    case kCancel:
      g_card->result = CHROME_RESULT_CODE_UNINSTALL_USER_CANCEL;
      ::DestroyWindow(g_card->hwnd);
      return;
    case kUninstall:
      g_card->result =
          g_card->checked
              ? static_cast<int>(CHROME_RESULT_CODE_UNINSTALL_DELETE_PROFILE)
              : static_cast<int>(content::RESULT_CODE_NORMAL_EXIT);
      ::DestroyWindow(g_card->hwnd);
      return;
    case kNothing:
      return;
  }
}

Target HitTest(POINT client) {
  const float s = g_card->dpi / 96.0f;
  const int margin = Px(kMargin, s);
  for (Target target : {kCheck, kCancel, kUninstall}) {
    const RECT rect = TargetRect(target, s, margin);
    if (::PtInRect(&rect, client)) {
      return target;
    }
  }
  return kNothing;
}

void SetHover(Target hover) {
  if (g_card->hover != hover) {
    g_card->hover = hover;
    Paint();
  }
}

void MoveFocus(bool back) {
  static constexpr Target kOrder[] = {kCheck, kCancel, kUninstall};
  int i = 0;
  while (kOrder[i] != g_card->focus) {
    ++i;
  }
  i = (i + (back ? 2 : 1)) % 3;
  g_card->focus = kOrder[i];
  g_card->focus_ring = true;
  Paint();
}

POINT PointOf(LPARAM lp) {
  return {static_cast<short>(LOWORD(lp)), static_cast<short>(HIWORD(lp))};
}

LRESULT CALLBACK WindowProc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
  if (!g_card || g_card->hwnd != hwnd) {
    return ::DefWindowProcW(hwnd, message, wp, lp);
  }
  switch (message) {
    case WM_NCHITTEST: {
      POINT p = PointOf(lp);
      ::ScreenToClient(hwnd, &p);
      // The card moves by any spot but its controls.
      return HitTest(p) != kNothing ? HTCLIENT : HTCAPTION;
    }
    case WM_MOUSEMOVE: {
      TRACKMOUSEEVENT track = {sizeof(track), TME_LEAVE, hwnd, 0};
      ::TrackMouseEvent(&track);
      SetHover(HitTest(PointOf(lp)));
      return 0;
    }
    case WM_MOUSELEAVE:
      SetHover(kNothing);
      return 0;
    case WM_SETCURSOR:
      if (g_card->hover != kNothing) {
        ::SetCursor(::LoadCursorW(nullptr, IDC_HAND));
        return TRUE;
      }
      break;
    case WM_LBUTTONDOWN:
      g_card->pressed = g_card->hover;
      if (g_card->pressed != kNothing) {
        g_card->focus = g_card->pressed;
      }
      g_card->focus_ring = false;
      ::SetCapture(hwnd);
      Paint();
      return 0;
    case WM_LBUTTONUP: {
      ::ReleaseCapture();
      const Target pressed = g_card->pressed;
      g_card->pressed = kNothing;
      if (pressed != kNothing && HitTest(PointOf(lp)) == pressed) {
        Activate(pressed);
      } else if (::IsWindow(hwnd)) {
        Paint();
      }
      return 0;
    }
    case WM_KEYDOWN:
      if (wp == VK_TAB) {
        MoveFocus(::GetKeyState(VK_SHIFT) < 0);
      } else if (wp == VK_SPACE) {
        g_card->focus_ring = true;
        Activate(g_card->focus);
      } else if (wp == VK_RETURN) {
        Activate(g_card->focus == kCheck ? kUninstall : g_card->focus);
      } else if (wp == VK_ESCAPE) {
        Activate(kCancel);
      }
      return 0;
    case WM_CLOSE:
      // Alt+F4, or the taskbar's Close: Loafer stays.
      Activate(kCancel);
      return 0;
    case WM_DPICHANGED: {
      g_card->dpi = HIWORD(wp);
      const RECT* suggested = reinterpret_cast<const RECT*>(lp);
      ::SetWindowPos(hwnd, nullptr, suggested->left, suggested->top,
                     suggested->right - suggested->left,
                     suggested->bottom - suggested->top,
                     SWP_NOZORDER | SWP_NOACTIVATE);
      Paint();
      return 0;
    }
    case WM_DESTROY:
      if (g_card->quit) {
        std::move(g_card->quit).Run();
      }
      return 0;
  }
  return ::DefWindowProcW(hwnd, message, wp, lp);
}

}  // namespace

bool ShowUninstallCard(int* result) {
  ULONG_PTR gdiplus = 0;
  LoaferGdipStartupInput input = {1, nullptr, FALSE, FALSE};
  if (GdiplusStartup(&gdiplus, &input, nullptr) != 0) {
    return false;
  }
  Card card;
  g_card = &card;

  // Loafer's own icon, for the taskbar and Alt+Tab.
  HICON big = nullptr, small = nullptr;
  wchar_t exe[MAX_PATH];
  if (::GetModuleFileNameW(nullptr, exe, MAX_PATH)) {
    ::ExtractIconExW(exe, 0, &big, &small, 1);
  }
  WNDCLASSEXW wc = {sizeof(wc)};
  wc.lpfnWndProc = WindowProc;
  wc.hInstance = CURRENT_MODULE();
  wc.hCursor = ::LoadCursorW(nullptr, IDC_ARROW);
  wc.lpszClassName = kWindowClass;
  wc.hIcon = big;
  wc.hIconSm = small;
  ::RegisterClassExW(&wc);

  // On the monitor under the pointer, in the middle of its work area: made
  // tiny there first, for that monitor's DPI.
  POINT cursor = {};
  ::GetCursorPos(&cursor);
  MONITORINFO monitor = {sizeof(monitor)};
  ::GetMonitorInfoW(::MonitorFromPoint(cursor, MONITOR_DEFAULTTOPRIMARY),
                    &monitor);
  const RECT& work = monitor.rcWork;
  card.hwnd = ::CreateWindowExW(
      WS_EX_LAYERED | WS_EX_APPWINDOW, kWindowClass, kTitle,
      WS_POPUP | WS_SYSMENU | WS_MINIMIZEBOX, (work.left + work.right) / 2,
      (work.top + work.bottom) / 2, 1, 1, nullptr, nullptr, CURRENT_MODULE(),
      nullptr);
  bool shown = false;
  if (card.hwnd) {
    shown = true;
    card.dpi = ::GetDpiForWindow(card.hwnd);
    card.dpi = card.dpi ? card.dpi : 96;
    Paint();
    ::ShowWindow(card.hwnd, SW_SHOW);
    if (!::SetForegroundWindow(card.hwnd)) {
      FLASHWINFO flash = {sizeof(flash), card.hwnd,
                          FLASHW_TRAY | FLASHW_TIMERNOFG, 0, 0};
      ::FlashWindowEx(&flash);
    }
    base::RunLoop run_loop;
    card.quit = run_loop.QuitClosure();
    run_loop.Run();
    *result = card.result;
  }
  g_card = nullptr;
  ::UnregisterClassW(kWindowClass, CURRENT_MODULE());
  if (big) {
    ::DestroyIcon(big);
  }
  if (small) {
    ::DestroyIcon(small);
  }
  GdiplusShutdown(gdiplus);
  return shown;
}

}  // namespace loafer
