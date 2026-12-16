// Loafer: a hairline of the active space's colour around the whole window.
//
// It has to be an overlay rather than a views::Border on BrowserView: that
// class lays its children out with BrowserViewLayout, which ignores border
// insets, and a View paints its border before its children, so the sidebar
// and the page would cover it. This view carries its own layer, sizes itself
// to its host, and takes no events.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SPACE_OUTLINE_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SPACE_OUTLINE_VIEW_H_

#include <optional>

#include "base/scoped_observation.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/view.h"
#include "ui/views/view_observer.h"

class LoaferSpaceOutlineView : public views::View, public views::ViewObserver {
  METADATA_HEADER(LoaferSpaceOutlineView, views::View)

 public:
  explicit LoaferSpaceOutlineView(views::View* host);
  LoaferSpaceOutlineView(const LoaferSpaceOutlineView&) = delete;
  LoaferSpaceOutlineView& operator=(const LoaferSpaceOutlineView&) = delete;
  ~LoaferSpaceOutlineView() override;

  // Adds one to `host` if it has none, and sets its colour. std::nullopt
  // removes the outline.
  static void SetFor(views::View* host, std::optional<SkColor> color);

  void SetOutlineColor(std::optional<SkColor> color);

  // views::View:
  void OnPaint(gfx::Canvas* canvas) override;

  // views::ViewObserver:
  void OnViewBoundsChanged(views::View* observed) override;
  void OnViewIsDeleting(views::View* observed) override;

 private:
  std::optional<SkColor> color_;
  base::ScopedObservation<views::View, views::ViewObserver> host_observation_{
      this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_SPACE_OUTLINE_VIEW_H_
