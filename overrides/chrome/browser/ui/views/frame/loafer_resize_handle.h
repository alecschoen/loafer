// Loafer (LOAF-86): the sidebar's resize handle, in the gap between the
// sidebar and the page -- where the one colour meets the page, as Zen's
// splitter. The whole gap takes the drag. On hover a line shows in it,
// against the page's edge, in the empty window's lighter shade of the space
// (LOAF-145).
//
// A native view on BrowserView, not part of the sidebar page: the page ends
// at the sidebar's edge and can only draw inside it, and nothing lies over
// the margin, so the view gets the pointer itself. Upstream's handle inside
// the region never did: the sidebar page's own window sits over it.
#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_RESIZE_HANDLE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_RESIZE_HANDLE_H_

#include <optional>

#include "base/memory/raw_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/views/view.h"
#include "ui/views/view_tracker.h"

class BrowserView;
class VerticalTabStripRegionView;

class LoaferResizeHandle : public views::View {
  METADATA_HEADER(LoaferResizeHandle, views::View)

 public:
  // The line: a pill this wide, in the middle of the handle.
  static constexpr int kLineWidth = 4;
  // As a split's grip (MultiContentsResizeHandle): 4 x 48 (LOAF-175).
  static constexpr int kLineHeight = 48;

  LoaferResizeHandle(BrowserView* browser_view,
                     VerticalTabStripRegionView* region);
  LoaferResizeHandle(const LoaferResizeHandle&) = delete;
  LoaferResizeHandle& operator=(const LoaferResizeHandle&) = delete;
  ~LoaferResizeHandle() override;

  // Whether |browser_view| has its handle at |point|, in its coordinates. The
  // handle lies over the sidebar page (LOAF-597), whose native window would
  // take the pointer first.
  static bool IsAt(const views::View* browser_view, const gfx::Point& point);

  // views::View:
  ui::Cursor GetCursor(const ui::MouseEvent& event) override;
  bool OnMousePressed(const ui::MouseEvent& event) override;
  bool OnMouseDragged(const ui::MouseEvent& event) override;
  void OnMouseReleased(const ui::MouseEvent& event) override;
  void OnMouseCaptureLost() override;
  void OnMouseEntered(const ui::MouseEvent& event) override;
  void OnMouseExited(const ui::MouseEvent& event) override;
  void OnPaint(gfx::Canvas* canvas) override;

 private:
  void SetLineShown(bool shown);
  SkColor LineColor() const;

  const raw_ptr<BrowserView> browser_view_;
  VerticalTabStripRegionView* region();

  // The region may go first as the browser view comes down.
  views::ViewTracker region_;
  // The drag: where it started, on the screen (the handle moves with the
  // width), and the width then. Unset between drags.
  std::optional<int> start_x_;
  int start_width_ = 0;
  int width_ = 0;
  base::TimeTicks last_press_;
  // The line shows a moment after the pointer comes, as Zen's does, so a
  // pointer passing by doesn't flash it; and all through a drag.
  bool line_shown_ = false;
  base::OneShotTimer show_timer_;
};

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_LOAFER_RESIZE_HANDLE_H_
