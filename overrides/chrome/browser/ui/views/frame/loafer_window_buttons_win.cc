#include "chrome/browser/ui/views/frame/loafer_window_buttons_win.h"

#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/numerics/safe_conversions.h"
#include "base/win/windows_version.h"
#include "cc/paint/paint_flags.h"
#include "chrome/browser/ui/views/frame/windows_icon_painter.h"
#include "ui/base/hit_test.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/compositor/layer.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/scoped_canvas.h"
#include "ui/strings/grit/ui_strings.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/view_targeter.h"
#include "ui/views/widget/widget.h"

namespace {

enum class Kind { kMinimise, kMaximise, kClose };

// As WindowsCaptionButton's: hovered and pressed, the glyph's colour at
// these alphas -- the soft hover Loafer's main window gives all three.
constexpr SkAlpha kHoveredAlpha = 0x1A;
constexpr SkAlpha kPressedAlpha = 0x33;
// An inactive window's glyphs, as Windows dims its own.
constexpr float kInactiveOpacity = 0.6f;

std::unique_ptr<Windows10IconPainter> MakePainter() {
  if (base::win::GetVersion() >= base::win::Version::WIN11) {
    return std::make_unique<Windows11IconPainter>();
  }
  return std::make_unique<Windows10IconPainter>();
}

}  // namespace

class LoaferWindowButtons::Button : public views::Button {
  METADATA_HEADER(Button, views::Button)

 public:
  Button(LoaferWindowButtons* owner, Kind kind, base::RepeatingClosure action)
      : views::Button(base::BindRepeating(
            [](base::RepeatingClosure a, const ui::Event&) { a.Run(); },
            std::move(action))),
        owner_(owner),
        kind_(kind),
        painter_(MakePainter()) {
    // Not focusable by default, only for accessibility, as Chromium's.
    SetFocusBehavior(FocusBehavior::ACCESSIBLE_ONLY);
    UpdateName();
  }

  void UpdateName() {
    int id = IDS_APP_ACCNAME_CLOSE;
    if (kind_ == Kind::kMinimise) {
      id = IDS_APP_ACCNAME_MINIMIZE;
    } else if (kind_ == Kind::kMaximise) {
      id = owner_->maximized() ? IDS_APP_ACCNAME_RESTORE
                               : IDS_APP_ACCNAME_MAXIMIZE;
    }
    const std::u16string name = l10n_util::GetStringUTF16(id);
    GetViewAccessibility().SetName(name);
    // Loafer's own tooltip, as the main window's (LOAF-476).
    SetTooltipText(name);
  }

  Kind kind() const { return kind_; }

  // views::Button:
  void PaintButtonContents(gfx::Canvas* canvas) override {
    const SkColor base = owner_->color();
    SkAlpha alpha = SK_AlphaTRANSPARENT;
    if (GetState() == STATE_PRESSED) {
      alpha = kPressedAlpha;
    } else if (GetState() == STATE_HOVERED) {
      alpha = kHoveredAlpha;
    }
    if (alpha) {
      canvas->FillRect(GetLocalBounds(), SkColorSetA(base, alpha));
    }

    SkColor symbol = base;
    const views::Widget* widget = GetWidget();
    if (widget && !widget->ShouldPaintAsActive() &&
        GetState() != STATE_HOVERED && GetState() != STATE_PRESSED) {
      symbol = SkColorSetA(
          base, base::ClampRound<SkAlpha>(SkColorGetA(base) * kInactiveOpacity));
    }

    // As WindowsCaptionButton::PaintSymbol: a 10 px glyph, centred, one
    // device pixel thick.
    gfx::ScopedCanvas scoped(canvas);
    const float scale = canvas->UndoDeviceScaleFactor();
    const int size = base::ClampRound(10 * scale);
    gfx::RectF bounds(GetLocalBounds());
    bounds.Scale(scale);
    gfx::Rect rect(gfx::ToEnclosingRect(bounds));
    rect.ClampToCenteredSize(gfx::Size(size, size));

    cc::PaintFlags flags;
    flags.setAntiAlias(false);
    flags.setColor(symbol);
    flags.setStyle(cc::PaintFlags::kStroke_Style);
    const int stroke = base::ClampRound(scale);
    flags.setStrokeWidth(stroke);
    switch (kind_) {
      case Kind::kMinimise:
        painter_->PaintMinimizeIcon(canvas, rect, flags);
        break;
      case Kind::kMaximise:
        if (owner_->maximized()) {
          painter_->PaintRestoreIcon(canvas, rect, flags);
        } else {
          painter_->PaintMaximizeIcon(canvas, rect, flags);
        }
        break;
      case Kind::kClose:
        // Chromium's halo round the cross.
        flags.setStrokeWidth(stroke + stroke * 0.05f);
        painter_->PaintCloseIcon(canvas, rect, flags);
        break;
    }
  }

 private:
  raw_ptr<LoaferWindowButtons> owner_;
  const Kind kind_;
  std::unique_ptr<Windows10IconPainter> painter_;
};

BEGIN_METADATA(LoaferWindowButtons, Button)
END_METADATA

LoaferWindowButtons::LoaferWindowButtons(base::RepeatingClosure minimise,
                                         base::RepeatingClosure toggle_maximise,
                                         base::RepeatingClosure close) {
  minimise_ = AddChildView(
      std::make_unique<Button>(this, Kind::kMinimise, std::move(minimise)));
  maximise_ = AddChildView(std::make_unique<Button>(
      this, Kind::kMaximise, std::move(toggle_maximise)));
  close_ = AddChildView(
      std::make_unique<Button>(this, Kind::kClose, std::move(close)));
  // Over the page's web contents, see-through between the glyphs.
  SetPaintToLayer();
  layer()->SetFillsBoundsOpaquely(false);
  SetEventTargeter(std::make_unique<views::ViewTargeter>(this));
}

LoaferWindowButtons::~LoaferWindowButtons() = default;

void LoaferWindowButtons::SetColor(SkColor color) {
  if (color == color_) {
    return;
  }
  color_ = color;
  for (views::View* button : children()) {
    button->SchedulePaint();
  }
}

void LoaferWindowButtons::SetMaximized(bool maximized) {
  maximized_ = maximized;
  maximise_->UpdateName();
  maximise_->SchedulePaint();
}

int LoaferWindowButtons::HitTestButtons(const gfx::Point& point) const {
  if (!GetVisible() || !GetLocalBounds().Contains(point)) {
    return HTNOWHERE;
  }
  if (maximise_->bounds().Contains(point) &&
      base::win::GetVersion() >= base::win::Version::WIN11) {
    return HTMAXBUTTON;
  }
  for (const views::View* button : children()) {
    if (button->bounds().Contains(point)) {
      return HTCLIENT;
    }
  }
  return HTNOWHERE;
}

bool LoaferWindowButtons::DoesIntersectRect(const views::View* target,
                                            const gfx::Rect& rect) const {
  if (!maximized_ && rect.CenterPoint().y() < resize_edge_) {
    return false;
  }
  return views::ViewTargeterDelegate::DoesIntersectRect(target, rect);
}

gfx::Size LoaferWindowButtons::CalculatePreferredSize(
    const views::SizeBounds& available_size) const {
  return gfx::Size(3 * kButtonWidth, kHeight);
}

void LoaferWindowButtons::Layout(PassKey) {
  int x = 0;
  for (views::View* button : children()) {
    button->SetBounds(x, 0, kButtonWidth, height());
    x += kButtonWidth;
  }
}

BEGIN_METADATA(LoaferWindowButtons)
END_METADATA
