// Loafer (LOAF-268): a popup window's bar. See the header.
#include "chrome/browser/ui/color/loafer_space_color_mixer.h"
#include "chrome/browser/ui/views/frame/loafer_popup_bar.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <utility>

#include "build/build_config.h"
#include "base/functional/bind.h"
#include "base/memory/raw_ref.h"
#include "base/no_destructor.h"
#include "base/containers/span.h"
#include "base/location.h"
#include "base/strings/escape.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/strings/stringprintf.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/favicon/favicon_utils.h"
#include "chrome/browser/ui/browser.h"
#include "chrome/browser/ui/browser_window/public/browser_window_features.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/shell/link_window.h"
#include "chrome/browser/ui/loafer/shell/lucide_icons.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/toolbar/toolbar_view.h"
#include "components/favicon/content/content_favicon_driver.h"
#include "components/omnibox/browser/location_bar_model.h"
#include "components/security_state/core/security_state.h"
#include "components/url_formatter/url_formatter.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_details.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/utils/SkParsePath.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/base/l10n/l10n_util.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/base/mojom/menu_source_type.mojom.h"
#include "ui/color/color_id.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/image/canvas_image_source.h"
#include "ui/gfx/paint_vector_icon.h"
#include "ui/gfx/text_constants.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/background.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/controls/button/image_button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/menu/menu_runner.h"
#include "ui/views/controls/menu/menu_types.h"
#include "ui/views/widget/widget.h"
#include "url/url_constants.h"

namespace {

// The bar's measures, at 100%. The dots are the sidebar's (sidebar.css,
// .wincontrols): 12 px, 8 apart, the text colour at 28% until the pointer
// is over them, then the familiar three colours.
constexpr int kDotSize = 12;
constexpr int kDotGap = 8;
constexpr int kDotsWidth = 3 * kDotSize + 2 * kDotGap;
constexpr int kGap = 8;
constexpr int kButtonGap = 6;
#if BUILDFLAG(IS_WIN)
// Windows' own minimise, maximise and close at the bar's right end
// (LOAF-481), the frame's caption buttons: 45 wide and a pixel apart
// (WindowsCaptionButton). The bar leaves them their room.
constexpr int kFrameButtonsWidth = 3 * 46;
#endif
constexpr int kPillRadius = 10;
constexpr int kPillPadding = 9;
constexpr int kIconSize = 16;
constexpr int kIconGap = 7;
constexpr SkColor kCloseColor = SkColorSetRGB(0xED, 0x6A, 0x5E);
constexpr SkColor kMinimiseColor = SkColorSetRGB(0xF4, 0xBF, 0x4F);
constexpr SkColor kMaximiseColor = SkColorSetRGB(0x61, 0xC5, 0x54);
constexpr SkColor kDangerColor = SkColorSetRGB(0xD9, 0x30, 0x25);

SkColor Over(SkColor top, float alpha, SkColor under) {
  return color_utils::AlphaBlend(top, under, alpha);
}

// The space mixer's surfaces (loafer_space_color_mixer.cc), from the
// window's background and text: a light space has dark text.
struct BarColors {
  SkColor bg = SK_ColorWHITE;
  SkColor text = SK_ColorBLACK;
  SkColor dim = SK_ColorGRAY;
  SkColor field = SK_ColorWHITE;
  SkColor hover = SK_ColorWHITE;
  SkColor pressed = SK_ColorWHITE;
  SkColor dot = SK_ColorGRAY;
};

// The theme's look the window |view| is in shows, or null.
const loafer::ThemeLook* ThemeLookFor(const views::View* view) {
  const views::Widget* widget = view->GetWidget();
  BrowserView* browser_view =
      widget ? BrowserView::GetBrowserViewForNativeWindow(
                   widget->GetNativeWindow())
             : nullptr;
  if (!browser_view || !browser_view->browser()) {
    return nullptr;
  }
  BrowserWindowInterface* browser = browser_view->browser();
  auto* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  return spaces ? spaces->WindowThemeLook(browser->GetSessionID().id())
                : nullptr;
}

BarColors ColorsOf(const views::View* view) {
  const ui::ColorProvider* cp = view->GetColorProvider();
  BarColors c;
  if (!cp) {
    return c;
  }
  c.bg = cp->GetColor(ui::kColorBubbleBackground);
  c.text = cp->GetColor(ui::kColorLabelForeground);
  c.dim = cp->GetColor(ui::kColorLabelForegroundSecondary);
  const bool light = color_utils::IsDark(c.text);
  // The sidebar's search bar: its --field.
  c.field = Over(SK_ColorWHITE, light ? 0.34f : 0.08f, c.bg);
  c.hover = Over(SK_ColorWHITE, light ? 0.55f : 0.14f, c.bg);
  c.pressed = Over(SK_ColorWHITE, light ? 0.72f : 0.20f, c.bg);
  c.dot = Over(c.text, 0.28f, c.bg);
  if (const loafer::ThemeLook* look = ThemeLookFor(view);
      look && !look->own_colors) {
    // A theme's shades are its text's, not white (LOAF-589).
    c.field = Over(c.text, 0.06f, c.bg);
    c.hover = Over(c.text, 0.09f, c.bg);
    c.pressed = Over(c.text, 0.16f, c.bg);
  }
  return c;
}

// A Lucide icon (lucide_icons.h, generated) as SkPaths, in its 24 px box.
std::vector<SkPath> LucidePaths(base::span<const char* const> shapes) {
  std::vector<SkPath> paths;
  for (const char* d : shapes) {
    if (std::optional<SkPath> path = SkParsePath::FromSVGString(d)) {
      paths.push_back(std::move(*path));
    }
  }
  return paths;
}

// Drawn as Lucide draws it: stroked 2 px at 24, round caps and joins,
// scaled into |size| px centred on |center|.
void PaintLucide(gfx::Canvas* canvas,
                 const std::vector<SkPath>& paths,
                 const gfx::PointF& center,
                 int size,
                 SkColor color) {
  canvas->Save();
  const float scale = size / 24.f;
  canvas->Translate(gfx::Vector2d(std::lround(center.x() - size / 2.f),
                                  std::lround(center.y() - size / 2.f)));
  canvas->Scale(scale, scale);
  cc::PaintFlags flags;
  flags.setAntiAlias(true);
  flags.setColor(color);
  flags.setStyle(cc::PaintFlags::kStroke_Style);
  flags.setStrokeWidth(2);
  flags.setStrokeCap(cc::PaintFlags::kRound_Cap);
  flags.setStrokeJoin(cc::PaintFlags::kRound_Join);
  for (const SkPath& path : paths) {
    canvas->DrawPath(path, flags);
  }
  canvas->Restore();
}

SkColor SpaceSwatch(const loafer::Space& space) {
  int rgb = 0;
  const std::string color = loafer::SpacesService::ShownLook(space).color;
  if (color.size() == 7 && color[0] == '#' &&
      base::HexStringToInt(color.substr(1), &rgb)) {
    return SkColorSetRGB((rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff);
  }
  return SkColorSetRGB(0x1e, 0x2b, 0x4a);
}

// A space's colour in the chip's menu: the chip's 12 px rounded square.
class SwatchSource : public gfx::CanvasImageSource {
 public:
  explicit SwatchSource(SkColor color)
      : gfx::CanvasImageSource(gfx::Size(16, 16)), color_(color) {}
  void Draw(gfx::Canvas* canvas) override {
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(color_);
    canvas->DrawRoundRect(gfx::RectF(2, 2, 12, 12), 4, flags);
  }

 private:
  const SkColor color_;
};

}  // namespace

// --- the dots ---------------------------------------------------------------

namespace {

// One dot: a circle in the bar's dot colour, or its own colour while the
// pointer is over any of the three, a little brighter under the pointer.
class PopupDot : public views::Button {
  METADATA_HEADER(PopupDot, views::Button)

 public:
  PopupDot(PressedCallback callback,
           SkColor colour,
           const std::u16string& name,
           const bool* group_hovered)
      : views::Button(std::move(callback)),
        colour_(colour),
        group_hovered_(group_hovered) {
    GetViewAccessibility().SetName(name);
    SetTooltipText(name);
    SetFocusBehavior(FocusBehavior::ACCESSIBLE_ONLY);
  }

  void PaintButtonContents(gfx::Canvas* canvas) override {
    SkColor fill = *group_hovered_ ? colour_ : ColorsOf(this).dot;
    if (*group_hovered_ && GetState() == STATE_HOVERED) {
      fill = color_utils::HSLShift(fill, {-1, -1, 0.58});
    }
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(fill);
    canvas->DrawCircle(gfx::RectF(GetLocalBounds()).CenterPoint(),
                       kDotSize / 2.f, flags);
  }

 private:
  const SkColor colour_;
  const raw_ptr<const bool> group_hovered_;
};

BEGIN_METADATA(PopupDot)
END_METADATA

}  // namespace

class LoaferPopupBar::Dots : public views::View {
  METADATA_HEADER(Dots, views::View)

 public:
  Dots(base::RepeatingClosure close,
       base::RepeatingClosure minimise,
       base::RepeatingClosure maximise) {
    SetNotifyEnterExitOnChild(true);
    AddDot(std::move(close), kCloseColor, u"Close");
    AddDot(std::move(minimise), kMinimiseColor, u"Minimise");
    AddDot(std::move(maximise), kMaximiseColor, u"Maximise");
  }

  // views::View:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override {
    return gfx::Size(kDotsWidth, kDotSize);
  }
  void Layout(PassKey) override {
    int x = 0;
    for (views::View* dot : children()) {
      dot->SetBounds(x, (height() - kDotSize) / 2, kDotSize, kDotSize);
      x += kDotSize + kDotGap;
    }
  }
  void OnMouseEntered(const ui::MouseEvent& event) override {
    SetHovered(true);
  }
  void OnMouseExited(const ui::MouseEvent& event) override {
    SetHovered(false);
  }

 private:
  void AddDot(base::RepeatingClosure action,
              SkColor colour,
              const std::u16string& name) {
    AddChildView(std::make_unique<PopupDot>(
        base::BindRepeating([](base::RepeatingClosure a,
                               const ui::Event&) { a.Run(); },
                            std::move(action)),
        colour, name, &hovered_));
  }

  void SetHovered(bool hovered) {
    if (hovered_ == hovered) {
      return;
    }
    hovered_ = hovered;
    for (views::View* dot : children()) {
      dot->SchedulePaint();
    }
  }

  bool hovered_ = false;
};

BEGIN_METADATA(LoaferPopupBar, Dots)
END_METADATA

// --- the address ------------------------------------------------------------

class LoaferPopupBar::Pill : public views::View {
  METADATA_HEADER(Pill, views::View)

 public:
  Pill() {
    icon_ = AddChildView(std::make_unique<views::ImageView>());
    icon_->SetImageSize(gfx::Size(kIconSize, kIconSize));
    host_ = AddChildView(std::make_unique<views::Label>());
    rest_ = AddChildView(std::make_unique<views::Label>());
    const gfx::FontList base;
    host_->SetFontList(
        base.Derive(0, gfx::Font::NORMAL, gfx::Font::Weight::SEMIBOLD));
    rest_->SetFontList(base);
    for (views::Label* label : {host_.get(), rest_.get()}) {
      label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
      label->SetAutoColorReadabilityEnabled(false);
      label->SetBackgroundColor(SK_ColorTRANSPARENT);
      label->SetSubpixelRenderingEnabled(false);
    }
    // The host's end -- the part that names the site -- always shows: a
    // host too long for the pill loses its start, never its end.
    host_->SetElideBehavior(gfx::ELIDE_HEAD);
    rest_->SetElideBehavior(gfx::ELIDE_TAIL);
    GetViewAccessibility().SetRole(ax::mojom::Role::kStaticText);
  }

  void SetAddress(const std::u16string& host, const std::u16string& rest) {
    host_->SetText(host);
    rest_->SetText(rest);
    GetViewAccessibility().SetName(host + rest);
    InvalidateLayout();
  }

  void SetIcon(const ui::ImageModel& image) { icon_->SetImage(image); }

  void SetColors(const BarColors& c) {
    fill_ = c.field;
    host_->SetEnabledColor(c.text);
    rest_->SetEnabledColor(c.dim);
    SchedulePaint();
  }

  // views::View:
  void Layout(PassKey) override {
    const int cy = height() / 2;
    int x = kPillPadding;
    icon_->SetBounds(x, cy - kIconSize / 2, kIconSize, kIconSize);
    x += kIconSize + kIconGap;
    const int room = std::max(0, width() - kPillPadding - x);
    const int text_h = host_->GetPreferredSize().height();
    const int host_w = std::min(host_->GetPreferredSize().width(), room);
    host_->SetBounds(x, cy - text_h / 2, host_w, text_h);
    rest_->SetBounds(x + host_w, cy - text_h / 2, room - host_w, text_h);
  }

  void OnPaint(gfx::Canvas* canvas) override {
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(fill_);
    canvas->DrawRoundRect(gfx::RectF(GetLocalBounds()), kPillRadius, flags);
  }

 private:
  raw_ptr<views::ImageView> icon_ = nullptr;
  raw_ptr<views::Label> host_ = nullptr;
  raw_ptr<views::Label> rest_ = nullptr;
  SkColor fill_ = SK_ColorWHITE;
};

BEGIN_METADATA(LoaferPopupBar, Pill)
END_METADATA

// --- the round buttons ------------------------------------------------------

namespace {

class RoundButton : public views::ImageButton {
  METADATA_HEADER(RoundButton, views::ImageButton)

 public:
  RoundButton(PressedCallback callback,
              const gfx::VectorIcon& icon,
              const std::u16string& name)
      : views::ImageButton(std::move(callback)), icon_(&icon) {
    Init(name);
  }
  // One of Lucide's (LOAF-504's back and forward), drawn from its paths.
  RoundButton(PressedCallback callback,
              base::span<const char* const> lucide,
              const std::u16string& name)
      : views::ImageButton(std::move(callback)), lucide_(LucidePaths(lucide)) {
    Init(name);
  }

  void SetColors(const BarColors& c) {
    colors_ = c;
    if (icon_) {
      SetImageModel(STATE_NORMAL,
                    ui::ImageModel::FromVectorIcon(*icon_, c.text, 16));
    }
    SchedulePaint();
  }

  // Held down while what it opened shows: the site-controls panel.
  void SetActive(bool active) {
    active_ = active;
    SchedulePaint();
  }

  // views::View:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override {
    return gfx::Size(LoaferPopupBar::kButtonSize, LoaferPopupBar::kButtonSize);
  }
  void PaintButtonContents(gfx::Canvas* canvas) override {
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(active_ || GetState() == STATE_PRESSED ? colors_.pressed
                   : GetState() == STATE_HOVERED          ? colors_.hover
                                                          : colors_.field);
    const gfx::PointF center = gfx::RectF(GetLocalBounds()).CenterPoint();
    canvas->DrawCircle(center, LoaferPopupBar::kButtonSize / 2.f, flags);
    // The icon over it; dimmed with nothing to do (back on the first page).
    if (!lucide_.empty()) {
      PaintLucide(canvas, lucide_, center, 16,
                  GetEnabled() ? colors_.text
                               : Over(colors_.text, 0.35f, colors_.field));
      return;
    }
    views::ImageButton::PaintButtonContents(canvas);
  }

 private:
  void Init(const std::u16string& name) {
    GetViewAccessibility().SetName(name);
    SetTooltipText(name);
    SetImageHorizontalAlignment(ALIGN_CENTER);
    SetImageVerticalAlignment(ALIGN_MIDDLE);
    SetFocusBehavior(FocusBehavior::ACCESSIBLE_ONLY);
  }

  const raw_ptr<const gfx::VectorIcon> icon_ = nullptr;
  const std::vector<SkPath> lucide_;
  BarColors colors_;
  bool active_ = false;
};

BEGIN_METADATA(RoundButton)
END_METADATA

}  // namespace

// --- a link window's space chip (LOAF-504) ----------------------------------

namespace {

// The chip's measures, mockup A: 28 px tall and round, 8 px in to a 12 px
// swatch with 4 px corners, 6 to the name, 6 to the 14 px arrow, 10 out.
constexpr int kChipPadLeft = 8;
constexpr int kChipPadRight = 10;
constexpr int kSwatch = 12;
constexpr int kChipGap = 6;
constexpr int kChevron = 14;
// The part of the chip that opens the menu: the arrow and its padding.
constexpr int kChipArrowZone = kChevron + kChipPadRight + kChipGap / 2;
// A long space name is cut off past this.
constexpr int kChipMaxText = 150;

}  // namespace

class LoaferPopupBar::SpaceChip : public views::Button {
  METADATA_HEADER(SpaceChip, views::Button)

 public:
  SpaceChip(base::RepeatingClosure send, base::RepeatingClosure menu)
      : views::Button(base::BindRepeating(&SpaceChip::Pressed,
                                          base::Unretained(this))),
        send_(std::move(send)),
        menu_(std::move(menu)),
        chevron_(LucidePaths(loafer::lucide::kChevronDown)) {
    label_ = AddChildView(std::make_unique<views::Label>());
    label_->SetFontList(gfx::FontList().Derive(0, gfx::Font::NORMAL,
                                               gfx::Font::Weight::SEMIBOLD));
    label_->SetHorizontalAlignment(gfx::ALIGN_LEFT);
    label_->SetAutoColorReadabilityEnabled(false);
    label_->SetBackgroundColor(SK_ColorTRANSPARENT);
    label_->SetSubpixelRenderingEnabled(false);
    label_->SetElideBehavior(gfx::ELIDE_TAIL);
    // Presses are the chip's, wherever on it.
    label_->SetCanProcessEventsWithinSubtree(false);
    SetFocusBehavior(FocusBehavior::ACCESSIBLE_ONLY);
  }

  void SetSpace(const std::u16string& name, SkColor swatch) {
    const std::u16string text = u"Open in " + name;
    if (label_->GetText() != text) {
      label_->SetText(text);
      GetViewAccessibility().SetName(text);
      // Ctrl+O does the same (LOAF-504).
      SetTooltipText(text + u" (Ctrl+O)");
      PreferredSizeChanged();
    }
    swatch_ = swatch;
    SchedulePaint();
  }

  void SetColors(const BarColors& c) {
    colors_ = c;
    label_->SetEnabledColor(c.text);
    SchedulePaint();
  }

  // Held down while its menu shows.
  void SetActive(bool active) {
    active_ = active;
    SchedulePaint();
  }

  bool OnArrow(const gfx::Point& point) const {
    return point.x() >= width() - kChipArrowZone;
  }

  // views::View:
  gfx::Size CalculatePreferredSize(
      const views::SizeBounds& available_size) const override {
    const int text = std::min(label_->GetPreferredSize().width(), kChipMaxText);
    return gfx::Size(kChipPadLeft + kSwatch + kChipGap + text + kChipGap +
                         kChevron + kChipPadRight,
                     LoaferPopupBar::kPillHeight);
  }
  void Layout(PassKey) override {
    const int x = kChipPadLeft + kSwatch + kChipGap;
    const int room =
        std::max(0, width() - x - kChipGap - kChevron - kChipPadRight);
    const int h = label_->GetPreferredSize().height();
    label_->SetBounds(x, (height() - h) / 2, room, h);
  }
  void PaintButtonContents(gfx::Canvas* canvas) override {
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(active_ || GetState() == STATE_PRESSED ? colors_.pressed
                   : GetState() == STATE_HOVERED          ? colors_.hover
                                                          : colors_.field);
    canvas->DrawRoundRect(gfx::RectF(GetLocalBounds()), height() / 2.f, flags);
    flags.setColor(swatch_);
    canvas->DrawRoundRect(
        gfx::RectF(kChipPadLeft, (height() - kSwatch) / 2.f, kSwatch, kSwatch),
        4, flags);
    PaintLucide(canvas, chevron_,
                gfx::PointF(width() - kChipPadRight - kChevron / 2.f,
                            height() / 2.f),
                kChevron, colors_.text);
  }

 private:
  void Pressed(const ui::Event& event) {
    if (event.IsLocatedEvent() &&
        OnArrow(event.AsLocatedEvent()->location())) {
      menu_.Run();
    } else {
      send_.Run();
    }
  }

  base::RepeatingClosure send_;
  base::RepeatingClosure menu_;
  const std::vector<SkPath> chevron_;
  raw_ptr<views::Label> label_ = nullptr;
  SkColor swatch_ = SK_ColorGRAY;
  BarColors colors_;
  bool active_ = false;
};

BEGIN_METADATA(LoaferPopupBar, SpaceChip)
END_METADATA

// The chip's menu: "Open in", then each space with its colour, the window's
// own in bold.
class LoaferPopupBar::SpaceMenuModel : public ui::SimpleMenuModel {
 public:
  explicit SpaceMenuModel(ui::SimpleMenuModel::Delegate* delegate)
      : ui::SimpleMenuModel(delegate) {}

  void SetCurrent(int32_t space) { current_ = space; }

  // ui::MenuModel:
  const gfx::FontList* GetLabelFontListAt(size_t index) const override {
    if (current_ && GetCommandIdAt(index) == current_) {
      static const base::NoDestructor<gfx::FontList> bold(
          gfx::FontList().Derive(0, gfx::Font::NORMAL,
                                 gfx::Font::Weight::SEMIBOLD));
      return bold.get();
    }
    return ui::SimpleMenuModel::GetLabelFontListAt(index);
  }

 private:
  int32_t current_ = 0;
};

// --- the bar ----------------------------------------------------------------

// static
bool LoaferPopupBar::WantsBar(const BrowserWindowInterface* browser) {
  // On Windows too (LOAF-481), with Windows' buttons in place of the dots.
  return browser &&
         browser->GetType() == BrowserWindowInterface::Type::TYPE_POPUP &&
         loafer::shell::AlwaysCustomFrame();
}

// static
LoaferPopupBar* LoaferPopupBar::FindIn(views::View* browser_view) {
  if (!browser_view) {
    return nullptr;
  }
  for (views::View* child : browser_view->children()) {
    if (auto* bar = views::AsViewClass<LoaferPopupBar>(child)) {
      return bar;
    }
  }
  return nullptr;
}

LoaferPopupBar::LoaferPopupBar(BrowserView* browser_view)
    : browser_view_(browser_view) {
  auto widget_call = [](BrowserView* bv, void (*act)(views::Widget*)) {
    return base::BindRepeating(
        [](BrowserView* bv, void (*act)(views::Widget*)) {
          if (views::Widget* w = bv->GetWidget()) {
            act(w);
          }
        },
        base::Unretained(bv), act);
  };
  dots_ = AddChildView(std::make_unique<Dots>(
      widget_call(browser_view, [](views::Widget* w) { w->Close(); }),
      widget_call(browser_view, [](views::Widget* w) { w->Minimize(); }),
      widget_call(browser_view, [](views::Widget* w) {
        w->IsMaximized() ? w->Restore() : w->Maximize();
      })));
#if BUILDFLAG(IS_WIN)
  // Windows' own buttons, the frame's, at the right end instead (LOAF-481).
  dots_->SetVisible(false);
#endif
  pill_ = AddChildView(std::make_unique<Pill>());
  site_controls_ = AddChildView(std::make_unique<RoundButton>(
      base::BindRepeating(&LoaferPopupBar::ToggleSiteControls,
                          base::Unretained(this)),
      vector_icons::kTuneIcon, u"Site controls"));
  open_as_tab_ = AddChildView(std::make_unique<RoundButton>(
      base::BindRepeating(&LoaferPopupBar::OpenAsTab, base::Unretained(this)),
      kOpenInNewIcon, u"Open as a tab"));
}

LoaferPopupBar::~LoaferPopupBar() {
  // The panel's host first: it reaches back into the window.
  site_controls_host_.reset();
  space_menu_runner_.reset();
}

// static
int LoaferPopupBar::Margin() {
  return std::max(
      4, static_cast<int>(std::lround(loafer::shell::ContentMargin() * 0.85)));
}

// static
int LoaferPopupBar::BarPadding() {
  return std::max(6, static_cast<int>(std::lround(Margin() * 0.75)));
}

int LoaferPopupBar::GetBarHeight() const {
  return 2 * BarPadding() + kPillHeight;
}

bool LoaferPopupBar::ShowsCard() const {
  return !browser_view_->IsFullscreen();
}

bool LoaferPopupBar::IsButtonAt(const gfx::Point& point) const {
  for (const views::View* button :
       {static_cast<const views::View*>(site_controls_.get()),
        static_cast<const views::View*>(open_as_tab_.get()),
        static_cast<const views::View*>(back_.get()),
        static_cast<const views::View*>(forward_.get()),
        static_cast<const views::View*>(chip_.get())}) {
    if (button && button->GetVisible() && button->bounds().Contains(point)) {
      return true;
    }
  }
  for (const views::View* dot : dots_->children()) {
    if (!dots_->GetVisible()) {
      break;
    }
    gfx::Rect r = dot->bounds();
    r.Offset(dots_->bounds().OffsetFromOrigin());
    if (r.Contains(point)) {
      return true;
    }
  }
  return false;
}

gfx::Size LoaferPopupBar::CalculatePreferredSize(
    const views::SizeBounds& available_size) const {
  return gfx::Size(0, GetBarHeight());
}

void LoaferPopupBar::Layout(PassKey) {
  const int m = Margin();
  const int cy = height() / 2;
  // The dots a little in from the margin, as the sidebar's sit in its
  // padding; the buttons end at the page card's edge.
  int x = m + 4;
  dots_->SetBounds(x, cy - kDotSize / 2, kDotsWidth, kDotSize);
  x += kDotsWidth + kGap + 4;
  int right = width() - m;
#if BUILDFLAG(IS_WIN)
  // No dots: the pill from the card's edge, and the round buttons ending
  // a little before Windows' own (LOAF-481).
  x = m;
  right = width() - kFrameButtonsWidth - kButtonGap;
#endif
  // A link window's back and forward, before the address (LOAF-504).
  for (views::View* button : {static_cast<views::View*>(back_.get()),
                              static_cast<views::View*>(forward_.get())}) {
    if (!button || !button->GetVisible()) {
      continue;
    }
    button->SetBounds(x, cy - kButtonSize / 2, kButtonSize, kButtonSize);
    x += kButtonSize + kButtonGap;
  }
  if (back_ && back_->GetVisible()) {
    x += kGap - kButtonGap;
  }
  // Its chip at the end, as wide as its name, up to a third of the bar.
  if (chip_ && chip_->GetVisible()) {
    const int w = std::min(chip_->GetPreferredSize().width(), width() / 3);
    right -= w;
    chip_->SetBounds(right, cy - kPillHeight / 2, w, kPillHeight);
    right -= kButtonGap;
  }
  for (views::View* button :
       {static_cast<views::View*>(open_as_tab_.get()),
        static_cast<views::View*>(site_controls_.get())}) {
    if (!button->GetVisible()) {
      continue;
    }
    right -= kButtonSize;
    button->SetBounds(right, cy - kButtonSize / 2, kButtonSize, kButtonSize);
    right -= kButtonGap;
  }
  right += kButtonGap - kGap;
  pill_->SetBounds(x, cy - kPillHeight / 2, std::max(0, right - x),
                   kPillHeight);
}

void LoaferPopupBar::AddedToWidget() {
  // Asked for here, but this runs inside Browser's constructor, before
  // Chromium lists the window, and SpacesService finds no window to paint
  // yet: it paints it once the window is listed (OnBrowserCreated), and a
  // website's popup again in its opener's space (NotePopupOpened). Kept for
  // a bar added to a widget again later.
  BrowserWindowInterface* browser = browser_view_->browser();
  if (auto* spaces =
          loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile())) {
    spaces->ApplySpaceOutline(browser->GetSessionID().id());
    if (!spaces_observation_.IsObserving()) {
      spaces_observation_.Observe(spaces);
    }
  }
  if (!widget_observation_.IsObserving()) {
    widget_observation_.Observe(GetWidget());
  }
  MaybeMakeLinkParts();
}

void LoaferPopupBar::OnThemeChanged() {
  views::View::OnThemeChanged();
  UpdateColors();
  UpdateIcon();
}

void LoaferPopupBar::UpdateColors() {
  const BarColors c = ColorsOf(this);
  pill_->SetColors(c);
  static_cast<RoundButton*>(site_controls_.get())->SetColors(c);
  static_cast<RoundButton*>(open_as_tab_.get())->SetColors(c);
  for (views::ImageButton* button : {back_.get(), forward_.get()}) {
    if (button) {
      static_cast<RoundButton*>(button)->SetColors(c);
    }
  }
  if (chip_) {
    chip_->SetColors(c);
  }
  dots_->SchedulePaint();
  // The band round the page is SpacesService's (ApplySpaceOutline); without
  // a space to paint, the window's own bubble colour.
  if (!browser_view_->background()) {
    browser_view_->SetBackground(
        views::CreateSolidBackground(ui::kColorBubbleBackground));
  }
}

void LoaferPopupBar::Update() {
  MaybeMakeLinkParts();
  content::WebContents* contents = browser_view_->GetActiveWebContents();
  if (contents != web_contents()) {
    Observe(contents);
    favicon_observation_.Reset();
    if (contents) {
      if (auto* driver =
              favicon::ContentFaviconDriver::FromWebContents(contents)) {
        favicon_observation_.Observe(driver);
      }
    }
  }

  // The location bar's own model: the same URL, with the same rules for a
  // pending navigation, that Chromium's popup location bar showed.
  LocationBarModel* model = LocationBarModel::From(browser_view_->browser());
  if (!model) {
    return;
  }
  const GURL url = model->GetURL();
  url::Parsed parsed;
  const std::u16string full = url_formatter::FormatUrl(
      url,
      url_formatter::kFormatUrlOmitDefaults |
          url_formatter::kFormatUrlOmitHTTPS |
          url_formatter::kFormatUrlOmitTrivialSubdomains,
      base::UnescapeRule::NORMAL, &parsed, nullptr, nullptr);
  std::u16string host, rest = full;
  if (parsed.host.is_nonempty()) {
    // Anything before the host (a scheme Chromium keeps, such as http://)
    // goes with it, so the bold part is everything up to the path.
    const size_t end = static_cast<size_t>(parsed.host.end());
    host = full.substr(0, end);
    rest = full.substr(end);
  }
  pill_->SetAddress(host, rest);
  // Site controls only where the panel has something to show: a web page
  // (Chromium's page info is never built for its own pages, LOAF-13).
  const bool can_show = LoaferSiteControlsHost::CanShowFor(contents);
  if (site_controls_->GetVisible() != can_show) {
    site_controls_->SetVisible(can_show);
    InvalidateLayout();
  }

  const security_state::SecurityLevel level = model->GetSecurityLevel();
  show_security_mark_ =
      level == security_state::WARNING || level == security_state::DANGEROUS ||
      (level == security_state::NONE && url.SchemeIs(url::kHttpScheme));
  UpdateIcon();
  UpdateHistoryButtons();
}

void LoaferPopupBar::UpdateIcon() {
  if (!GetColorProvider()) {
    return;
  }
  LocationBarModel* model = LocationBarModel::From(browser_view_->browser());
  if (show_security_mark_ && model) {
    const bool danger =
        model->GetSecurityLevel() == security_state::DANGEROUS;
    pill_->SetIcon(ui::ImageModel::FromVectorIcon(
        model->GetVectorIcon(), danger ? kDangerColor : ColorsOf(this).text,
        kIconSize));
    return;
  }
  content::WebContents* contents = web_contents();
  auto* driver =
      contents ? favicon::ContentFaviconDriver::FromWebContents(contents)
               : nullptr;
  gfx::Image favicon = driver ? driver->GetFavicon() : gfx::Image();
  pill_->SetIcon(favicon.IsEmpty()
                     ? favicon::GetDefaultFaviconModel(ui::kColorBubbleBackground)
                     : ui::ImageModel::FromImage(favicon));
}

void LoaferPopupBar::ToggleSiteControls() {
  if (!site_controls_host_) {
    site_controls_host_ = std::make_unique<LoaferSiteControlsHost>(
        browser_view_.get(),
        base::BindRepeating(
            [](LoaferPopupBar* bar, bool shown) {
              static_cast<RoundButton*>(bar->site_controls_.get())
                  ->SetActive(shown);
            },
            // The host is ours and goes first in our destructor.
            base::Unretained(this)));
  }
  // Below the pill, from its left, as below the sidebar's search bar.
  site_controls_host_->Toggle(pill_->GetBoundsInScreen(), SiteControlsLook());
}

void LoaferPopupBar::OpenAsTab() {
  BrowserWindowInterface* browser = browser_view_->browser();
  if (auto* spaces =
          loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile())) {
    spaces->OpenPopupAsTab(browser);
  }
}

bool LoaferPopupBar::IsLinkWindow() const {
  BrowserWindowInterface* browser = browser_view_->browser();
  auto* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  return spaces && spaces->IsLinkWindow(browser->GetSessionID().id());
}

void LoaferPopupBar::MaybeMakeLinkParts() {
  if (chip_ || !IsLinkWindow()) {
    return;
  }
  auto go = [](LoaferPopupBar* bar, bool back) {
    content::WebContents* contents = bar->browser_view_->GetActiveWebContents();
    if (!contents) {
      return;
    }
    content::NavigationController& history = contents->GetController();
    if (back && history.CanGoBack()) {
      history.GoBack();
    } else if (!back && history.CanGoForward()) {
      history.GoForward();
    }
  };
  // Before the pill, in that order.
  back_ = AddChildViewAt(
      std::make_unique<RoundButton>(
          base::BindRepeating(go, base::Unretained(this), true),
          loafer::lucide::kArrowLeft, u"Back"),
      GetIndexOf(pill_).value());
  forward_ = AddChildViewAt(
      std::make_unique<RoundButton>(
          base::BindRepeating(go, base::Unretained(this), false),
          loafer::lucide::kArrowRight, u"Forward"),
      GetIndexOf(pill_).value());
  chip_ = AddChildView(std::make_unique<SpaceChip>(
      base::BindRepeating(&LoaferPopupBar::SendToSpace, base::Unretained(this),
                          0),
      base::BindRepeating(&LoaferPopupBar::ShowSpaceMenu,
                          base::Unretained(this))));
  // The chip does what "Open as a tab" did, into a space it names.
  open_as_tab_->SetVisible(false);
  if (GetColorProvider()) {
    UpdateColors();
  }
  UpdateChip();
  UpdateHistoryButtons();
  InvalidateLayout();
}

void LoaferPopupBar::UpdateHistoryButtons() {
  if (!back_) {
    return;
  }
  content::WebContents* contents = browser_view_->GetActiveWebContents();
  back_->SetEnabled(contents && contents->GetController().CanGoBack());
  forward_->SetEnabled(contents && contents->GetController().CanGoForward());
}

void LoaferPopupBar::UpdateChip() {
  if (!chip_) {
    return;
  }
  BrowserWindowInterface* browser = browser_view_->browser();
  auto* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  const loafer::Space* space =
      spaces ? spaces->GetSpace(
                   spaces->LinkWindowSpace(browser->GetSessionID().id()))
             : nullptr;
  if (!space) {
    return;
  }
  chip_->SetSpace(base::UTF8ToUTF16(space->name), SpaceSwatch(*space));
  InvalidateLayout();
}

void LoaferPopupBar::SendToSpace(int32_t space) {
  // Not from inside the button's or the menu's own handling: the window
  // goes once its page has left it (LOAF-256).
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](base::WeakPtr<LoaferPopupBar> bar, int32_t space) {
                       if (!bar) {
                         return;
                       }
                       BrowserWindowInterface* browser =
                           bar->browser_view_->browser();
                       if (auto* spaces =
                               loafer::SpacesServiceFactory::GetForProfile(
                                   browser->GetProfile())) {
                         spaces->OpenPopupAsTab(browser, space);
                       }
                     },
                     weak_factory_.GetWeakPtr(), space));
}

void LoaferPopupBar::ShowSpaceMenu() {
  BrowserWindowInterface* browser = browser_view_->browser();
  auto* spaces =
      loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile());
  if (!spaces || !chip_ || !GetWidget()) {
    return;
  }
  space_menu_runner_.reset();
  space_menu_ = std::make_unique<SpaceMenuModel>(this);
  space_menu_->SetCurrent(
      spaces->LinkWindowSpace(browser->GetSessionID().id()));
  space_menu_->AddTitle(u"Open in");
  for (const loafer::Space& space : spaces->spaces()) {
    space_menu_->AddItemWithIcon(
        space.id, base::UTF8ToUTF16(space.name),
        ui::ImageModel::FromImageSkia(
            gfx::CanvasImageSource::MakeImageSkia<SwatchSource>(
                SpaceSwatch(space))));
  }
  space_menu_runner_ = std::make_unique<views::MenuRunner>(
      space_menu_.get(), views::MenuRunner::CONTEXT_MENU,
      base::BindRepeating(
          [](base::WeakPtr<LoaferPopupBar> bar) {
            if (bar && bar->chip_) {
              bar->chip_->SetActive(false);
            }
          },
          weak_factory_.GetWeakPtr()));
  chip_->SetActive(true);
  // Below the chip, its right edges lined up.
  space_menu_runner_->RunMenuAt(GetWidget(), nullptr,
                                chip_->GetBoundsInScreen(),
                                views::MenuAnchorPosition::kTopRight,
                                ui::mojom::MenuSourceType::kMouse);
}

void LoaferPopupBar::ExecuteCommand(int command_id, int event_flags) {
  SendToSpace(command_id);
}

void LoaferPopupBar::OnSpacesChanged() {
  UpdateChip();
}

void LoaferPopupBar::OnWidgetDestroying(views::Widget* widget) {
  widget_observation_.Reset();
  // The size it was left at is the next one's (LOAF-504) -- kept as a
  // popup's initial bounds are read: the size of its content area, which
  // BrowserView::GetSavedWindowPlacement grows again by the frame (and a
  // shown toolbar). The window's own size, saved, grew by the frame with
  // every link window (700x520 came back as 708x524 on headless).
  if (!chip_) {
    return;
  }
  // The frame round the client area as it's laid out now (window less
  // BrowserView), taken off the restored size: NonClientView's
  // GetWindowBoundsForClientBounds, asked at close, gave -8x-4 on headless
  // where the window had come out 8x4 bigger than asked.
  gfx::Size size = widget->GetRestoredBounds().size();
  const gfx::Size window = widget->GetWindowBoundsInScreen().size();
  const gfx::Size client = browser_view_->size();
  size.Enlarge(client.width() - window.width(),
               client.height() - window.height());
  if (browser_view_->IsToolbarVisible() && browser_view_->toolbar()) {
    size.Enlarge(0, -browser_view_->toolbar()->GetPreferredSize().height());
  }
  loafer::shell::SaveLinkWindowSize(size);
}

void LoaferPopupBar::NavigationEntryCommitted(
    const content::LoadCommittedDetails& load_details) {
  UpdateHistoryButtons();
}

void LoaferPopupBar::NavigationEntriesDeleted() {
  UpdateHistoryButtons();
}

void LoaferPopupBar::NavigationListPruned(
    const content::PrunedDetails& pruned_details) {
  UpdateHistoryButtons();
}

LoaferSiteControlsHost::Look LoaferPopupBar::SiteControlsLook() const {
  // The sidebar's look for the popup's space (sidebar.ts, accentVars()):
  // the panel reads these variables. The colour and text from the window's
  // provider, which the space mixer fills; a gradient's ends from the space.
  const BarColors c = ColorsOf(this);
  const bool light = color_utils::IsDark(c.text);
  const auto css = [](SkColor x) {
    return base::StringPrintf("#%02x%02x%02x", SkColorGetR(x), SkColorGetG(x),
                              SkColorGetB(x));
  };
  const std::string on = css(c.text);
  LoaferSiteControlsHost::Look look;
  look["--accent"] = css(c.bg);
  look["--navy"] = css(c.bg);
  look["--on"] = on;
  look["--text"] = on;
  look["--text-dim"] = "color-mix(in srgb, " + on + " 62%, transparent)";
  look["--pill"] = light ? "rgba(255, 255, 255, .72)" : "rgba(255, 255, 255, .16)";
  look["--field"] = light ? "rgba(255, 255, 255, .34)" : "rgba(255, 255, 255, .08)";
  look["--hover"] = light ? "rgba(255, 255, 255, .26)" : "rgba(255, 255, 255, .07)";
  look["--line"] = light ? "rgba(0, 0, 0, .14)" : "rgba(255, 255, 255, .14)";
  look["--warn"] = light ? "#8a4310" : "#ffd8a8";
  if (const loafer::ThemeLook* shown = ThemeLookFor(this)) {
    // A theme's (themeShades() in loafer_space_colors.ts); the page takes
    // its shapes from --theme.
    const loafer::ThemeLook theme =
        loafer::LookOn(*shown, c.bg, std::nullopt, light);
    if (!theme.own_colors) {
      look["--text-dim"] = css(theme.dim);
      look["--pill"] = "color-mix(in srgb, " + on + " 16%, transparent)";
      look["--field"] = "color-mix(in srgb, " + on + " 6%, transparent)";
      look["--hover"] = "color-mix(in srgb, " + on + " 9%, transparent)";
    }
    look["--line"] = css(theme.line);
    look["--theme-accent"] = css(theme.accent);
    look["--theme"] =
        theme.own_colors
            ? loafer::OwnColorsText(theme.id, light ? "dark" : "light")
            : theme.id;
  }
  look["--grad1"] = "";
  look["--grad2"] = "";
  BrowserWindowInterface* browser = browser_view_->browser();
  if (auto* spaces =
          loafer::SpacesServiceFactory::GetForProfile(browser->GetProfile())) {
    if (const auto colors =
            spaces->WindowColors(browser->GetSessionID().id());
        colors && colors->second) {
      look["--grad1"] = css(colors->first);
      look["--grad2"] = css(*colors->second);
    }
  }
  return look;
}

void LoaferPopupBar::WebContentsDestroyed() {
  favicon_observation_.Reset();
  Observe(nullptr);
}

void LoaferPopupBar::OnFaviconUpdated(favicon::FaviconDriver* favicon_driver,
                                      NotificationIconType notification_icon_type,
                                      const GURL& icon_url,
                                      bool icon_url_changed,
                                      const gfx::Image& image) {
  UpdateIcon();
}

BEGIN_METADATA(LoaferPopupBar)
END_METADATA
