#include "chrome/browser/ui/views/frame/loafer_frozen_page.h"

#include <string>
#include <utility>

#include "cc/paint/paint_flags.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/contents_container_view.h"
#include "chrome/browser/ui/views/frame/contents_web_view.h"
#include "chrome/browser/ui/views/frame/loafer_tab_fade.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkRRect.h"
#include "ui/aura/window.h"
#include "ui/base/cursor/cursor.h"
#include "ui/base/cursor/mojom/cursor_type.mojom-shared.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/events/event.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/font_list.h"
#include "ui/gfx/geometry/skia_conversions.h"
#include "ui/gfx/text_utils.h"
#include "ui/compositor/layer.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/view_class_properties.h"
#include "ui/views/widget/widget.h"

namespace {

// Dark enough to read as "not live", light enough to still see the page.
constexpr SkColor kDim = SkColorSetA(SK_ColorBLACK, 0x73);
constexpr SkColor kPill = SkColorSetA(SK_ColorBLACK, 0xa6);
constexpr int kPillHeight = 32;
constexpr int kPillPadding = 16;

class FrozenView : public views::View {
  METADATA_HEADER(FrozenView, views::View)

 public:
  FrozenView() = default;

  // The pictures and where each was in the card: one for a page, one per
  // half for a split (LOAF-115). An empty rect is the whole card; a null
  // image, white until its picture lands.
  void SetPieces(std::vector<LoaferFrozenPage::Piece> pieces, SkColor gap) {
    pieces_ = std::move(pieces);
    gap_ = gap;
    SchedulePaint();
  }
  void SetPieceImage(size_t index, const gfx::ImageSkia& image) {
    if (index < pieces_.size()) {
      pieces_[index].image = image;
      SchedulePaint();
    }
  }
  void SetOnClick(base::RepeatingClosure on_click) {
    on_click_ = std::move(on_click);
  }
  void SetRadius(int radius) {
    if (radius_ != radius) {
      radius_ = radius;
      SchedulePaint();
    }
  }

  // views::View:
  void OnPaint(gfx::Canvas* canvas) override {
    const gfx::Rect r = GetLocalBounds();
    // A split's two cards: the space colour between them, as in the window
    // it was taken from; the card's outer corners stay the window's own.
    if (pieces_.size() == 2) {
      const gfx::Rect a = pieces_[0].rect, b = pieces_[1].rect;
      const gfx::Rect gap = a.y() == b.y()
          ? gfx::Rect(a.right(), r.y(), std::max(0, b.x() - a.right()), r.height())
          : gfx::Rect(r.x(), a.bottom(), r.width(), std::max(0, b.y() - a.bottom()));
      canvas->FillRect(gap, gap_);
    }
    for (const LoaferFrozenPage::Piece& piece : pieces_) {
      const gfx::Rect p = piece.rect.IsEmpty() ? r : piece.rect;
      canvas->Save();
      // A page's card is rounded (LOAF-56); square in fullscreen (LOAF-97).
      if (radius_ > 0) {
        canvas->ClipPath(SkPath::RRect(SkRRect::MakeRectXY(
                             gfx::RectToSkRect(p), radius_, radius_)),
                         /*do_anti_alias=*/true);
      }
      if (piece.image.isNull()) {
        canvas->FillRect(p, SK_ColorWHITE);  // until the picture lands
      } else {
        canvas->DrawImageInt(piece.image, 0, 0, piece.image.width(),
                             piece.image.height(), p.x(), p.y(), p.width(),
                             p.height(), /*filter=*/true);
      }
      canvas->FillRect(p, kDim);
      canvas->Restore();
    }
    canvas->Save();
    const std::u16string text =
        u"Open in another window · Click to bring it here";
    const gfx::FontList font = gfx::FontList().DeriveWithSizeDelta(1);
    const int width = gfx::GetStringWidth(text, font) + 2 * kPillPadding;
    const gfx::Rect pill(r.x() + (r.width() - width) / 2,
                         r.y() + (r.height() - kPillHeight) / 2, width,
                         kPillHeight);
    cc::PaintFlags flags;
    flags.setAntiAlias(true);
    flags.setColor(kPill);
    canvas->DrawRoundRect(pill, kPillHeight / 2, flags);
    canvas->DrawStringRectWithFlags(text, font, SK_ColorWHITE, pill,
                                    gfx::Canvas::TEXT_ALIGN_CENTER);
    canvas->Restore();
  }
  bool OnMousePressed(const ui::MouseEvent& event) override {
    return event.IsOnlyLeftMouseButton();
  }
  void OnMouseReleased(const ui::MouseEvent& event) override {
    if (HitTestPoint(event.location()) && on_click_) {
      on_click_.Run();
    }
  }
  ui::Cursor GetCursor(const ui::MouseEvent& event) override {
    return ui::mojom::CursorType::kHand;
  }

 private:
  std::vector<LoaferFrozenPage::Piece> pieces_;
  SkColor gap_ = SK_ColorTRANSPARENT;
  base::RepeatingClosure on_click_;
  int radius_ = 0;
};

BEGIN_METADATA(FrozenView)
END_METADATA

}  // namespace

LoaferFrozenPage::LoaferFrozenPage(BrowserView* browser_view)
    : browser_view_(browser_view) {}

LoaferFrozenPage::~LoaferFrozenPage() {
  ReleasePages();
  card_observation_.Reset();
  // Let go of it before it goes: a raw_ptr outliving what it points at
  // aborts a Dev build at quit.
  views::View* view = view_;
  view_ = nullptr;
  if (view && view->parent()) {
    view->parent()->RemoveChildViewT(view);
  }
}

LoaferFrozenPage::Piece::Piece() = default;
LoaferFrozenPage::Piece::Piece(const Piece&) = default;
LoaferFrozenPage::Piece& LoaferFrozenPage::Piece::operator=(const Piece&) =
    default;
LoaferFrozenPage::Piece::~Piece() = default;

void LoaferFrozenPage::Show(std::vector<Piece> pieces,
                            SkColor gap,
                            base::RepeatingClosure on_click) {
  views::View* card =
      browser_view_ ? browser_view_->multi_contents_view() : nullptr;
  if (!card) {
    return;
  }
  if (!view_) {
    auto view = std::make_unique<FrozenView>();
    view->SetPaintToLayer();
    view->layer()->SetFillsBoundsOpaquely(false);
    // Placed by Follow(), not by the card's own layout of its pages.
    view->SetProperty(views::kViewIgnoredByLayoutKey, true);
    view_ = card->AddChildView(std::move(view));
  }
  // The picture is what the window shows now: a tab switch's fade (LOAF-344)
  // started on the way here -- the window moved on to another tab, then to
  // the empty window -- ends, and none starts while it is up.
  LoaferTabFade::SetHeld(browser_view_, true);
  auto* view = static_cast<FrozenView*>(view_.get());
  view->SetPieces(std::move(pieces), gap);
  view->SetOnClick(std::move(on_click));
  if (!card_observation_.IsObservingSource(card)) {
    card_observation_.Reset();
    card_observation_.Observe(card);
  }
  // On top of whatever the card has had added since.
  card->ReorderChildView(view_, card->children().size());
  view_->SetVisible(true);
  Follow();
}

void LoaferFrozenPage::SetImage(size_t piece, const gfx::ImageSkia& image) {
  if (view_) {
    static_cast<FrozenView*>(view_.get())->SetPieceImage(piece, image);
  }
}

void LoaferFrozenPage::Hide() {
  LoaferTabFade::SetHeld(browser_view_, false);
  ReleasePages();
  if (view_) {
    view_->SetVisible(false);
    static_cast<FrozenView*>(view_.get())->SetPieces({}, SK_ColorTRANSPARENT);
  }
}

bool LoaferFrozenPage::IsShowing() const {
  return view_ && view_->GetVisible();
}

void LoaferFrozenPage::OnViewBoundsChanged(views::View* observed_view) {
  if (IsShowing()) {
    Follow();
  }
}

void LoaferFrozenPage::OnViewIsDeleting(views::View* observed_view) {
  card_observation_.Reset();
  ReleasePages();
  view_ = nullptr;  // the card's child, going with it
}

void LoaferFrozenPage::Follow() {
  views::View* card =
      browser_view_ ? browser_view_->multi_contents_view() : nullptr;
  if (!view_ || !card) {
    return;
  }
  view_->SetBoundsRect(card->GetLocalBounds());
  static_cast<FrozenView*>(view_.get())
      ->SetRadius(browser_view_->IsFullscreen()
                      ? 0
                      : loafer::shell::ContentCornerRadius());
  // The pages under it take no pointer, so the click is the picture's. The
  // clip window NativeViewHost wraps round a page belongs to this window and
  // stays here, so it's that one; a page's own window travels with its tab,
  // so it's only ever the empty window's -- never a tab that may be on its
  // way to another window, where it would then take no pointer either.
  for (auto& container : browser_view_->GetContentsContainerViews()) {
    ContentsWebView* web_view =
        container ? container->contents_view() : nullptr;
    views::NativeViewHost* holder = web_view ? web_view->holder() : nullptr;
    if (!holder) {
      continue;
    }
    aura::Window* page = holder->native_view();
    aura::Window* clip = holder->GetNativeViewContainer();
    content::WebContents* contents = web_view->web_contents();
    aura::Window* window =
        clip && clip != page ? clip
        : contents && loafer::shell::IsPlaceholderTab(contents) ? page
                                                                 : nullptr;
    if (window && !pages_.Contains(window)) {
      pages_.Add(window);
      window->SetEventTargetingPolicy(aura::EventTargetingPolicy::kNone);
    }
  }
}

void LoaferFrozenPage::ReleasePages() {
  while (!pages_.windows().empty()) {
    aura::Window* window = pages_.Pop();
    window->SetEventTargetingPolicy(
        aura::EventTargetingPolicy::kTargetAndDescendants);
  }
}
