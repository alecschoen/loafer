#!/usr/bin/env python3
"""Split view in Loafer's framing (LOAF-110, LOAF-112).

  gen-split-view.py <chromium work tree>

Chromium 154's split view draws two pages in one MultiContentsView: a card
of the theme's colour, each page inset in it by 8 px with 6 px corners, a
grey outline round each, and a mini toolbar on the inactive one (the site
and a menu). In Loafer the card is the page's own place in the space-colour
margin (gen-shell.py, 12f), so a split shows as the maintainer asked (2026-09-28):
each page its own card, as the single page is, the margin between them.

  - multi_contents_view.cc: no themed background behind the halves, so the
    space colour shows between them; each half takes the page's corners
    (10 px, square in fullscreen, square tops under an infobar) rather than
    upstream's fixed 6; drag and drop onto the page's edge works over
    internal pages too (upstream allows only the NTP among chrome:// pages).
  - multi_contents_drop_target_view.cc: the drop target shown while a tab
    is dragged to the page's edge, as a card of the page's kind: flush with
    the margin, the margin's gap to the page, the page's corners, and the
    look of the sidebar's own drop slot -- its text colour at 14% over the
    space, a dashed outline; no separator line beside it.
  - multi_contents_view.h: the drop target view, for the sidebar's own tab
    drags, which reach the page through a drop catcher of Loafer's rather
    than the tab strip's drag controller (LOAF-112).
  - contents_container_view.cc: no padding, outline or mini toolbar on a
    half -- nothing marks the active one (2026-09-28).
  - multi_contents_resize_area.cc: the divider is the margin's width, so
    the gap between the cards is where it is grabbed.
  - chrome/browser/ui/tabs/features.cc: top/bottom splits
    (kSplitViewHorizontal, experimental and off upstream; the maintainer wants
    them).

The layout's own insets for a split go to zero in gen-shell.py (12f'),
beside the margin that replaces them.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-split-view.py <chromium_src_root>")
    root = sys.argv[1]
    frame = root + "/chrome/browser/ui/views/frame/"

    # 1. MultiContentsView.
    mcv = frame + "multi_contents_view.cc"
    edit(mcv,
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n',
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n'
         '#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "multi contents view: include")
    edit(mcv,
         "  const bool show_background =\n"
         "      drop_target_view_->GetVisible() || IsInSplitView();\n",
         "  // Loafer: nothing behind the halves, or a drop target -- the window's\n"
         "  // space colour shows between them, as in the margin (LOAF-112).\n"
         "  const bool show_background =\n"
         "      !loafer::shell::AlwaysCustomFrame() &&\n"
         "      (drop_target_view_->GetVisible() || IsInSplitView());\n",
         "multi contents view: no background")
    edit(mcv,
         "    contents_container_view->SetRoundedCorners(\n"
         "        is_in_split\n"
         "            ? kSplitViewContentRoundedCorners\n"
         "            : (is_active ? GetBackgroundRadii() : gfx::RoundedCornersF()));\n",
         "    // Loafer: in a split each half is a card of its own, with the\n"
         "    // page's corners -- square in fullscreen (LOAF-97), as the layout\n"
         "    // sets them -- rather than upstream's fixed 6 (LOAF-112).\n"
         "    contents_container_view->SetRoundedCorners(\n"
         "        is_in_split\n"
         "            ? (loafer::shell::AlwaysCustomFrame()\n"
         "                   ? GetBackgroundRadii()\n"
         "                   : kSplitViewContentRoundedCorners)\n"
         "            : (is_active ? GetBackgroundRadii() : gfx::RoundedCornersF()));\n",
         "multi contents view: split corners are the page's")
    edit(mcv,
         "  if (!IsInSplitView()) {\n"
         "    GetActiveContentsContainerView()->SetRoundedCorners(radii);\n"
         "    GetInactiveContentsContainerView()->SetRoundedCorners(\n"
         "        gfx::RoundedCornersF());\n"
         "  }\n"
         "}\n",
         "  if (!IsInSplitView()) {\n"
         "    GetActiveContentsContainerView()->SetRoundedCorners(radii);\n"
         "    GetInactiveContentsContainerView()->SetRoundedCorners(\n"
         "        gfx::RoundedCornersF());\n"
         "  } else if (loafer::shell::AlwaysCustomFrame()) {\n"
         "    // Loafer: the halves follow too, into fullscreen and out.\n"
         "    UpdateContentsBorderAndOverlay();\n"
         "  }\n"
         "}\n",
         "multi contents view: halves follow the corners")
    edit(mcv,
         "  const auto* web_contents = active_contents_view->web_contents();\n"
         "  return !web_contents ||\n",
         "  const auto* web_contents = active_contents_view->web_contents();\n"
         "  // Loafer: a tab dropped from the sidebar onto an internal page's edge\n"
         "  // splits with it too; the NTP exception upstream makes is its only\n"
         "  // chrome:// page a drag should reach. Never the empty window's\n"
         "  // placeholder: nothing is on screen to split with (LOAF-112).\n"
         "  if (loafer::shell::AlwaysCustomFrame()) {\n"
         "    return !web_contents || !loafer::shell::IsPlaceholderTab(\n"
         "                                const_cast<content::WebContents*>(web_contents));\n"
         "  }\n"
         "  return !web_contents ||\n",
         "multi contents view: drops over internal pages")
    edit(mcv,
         "    const auto split_view_insets =\n"
         "        gfx::Insets::TLBR(split_view_insets_.top(), kSplitViewContentInset,\n"
         "                          kSplitViewContentInset, kSplitViewContentInset);\n",
         "    // Loafer: none, as the layout sets them (gen-shell.py, 12f').\n"
         "    const auto split_view_insets =\n"
         "        loafer::shell::AlwaysCustomFrame()\n"
         "            ? gfx::Insets()\n"
         "            : gfx::Insets::TLBR(split_view_insets_.top(),\n"
         "                                kSplitViewContentInset,\n"
         "                                kSplitViewContentInset,\n"
         "                                kSplitViewContentInset);\n",
         "multi contents view: no insets while animating")
    # The divider dragged to the edge ends the split (LOAF-187,
    # 2026-09-29). The sizes stop at a minimum (GetMinViewSize: 200 px or
    # 10%); held well past it, the half about to go is dimmed (its own
    # dialog scrim, already the half's corners), and let go there the split
    # is separated as the menu's Separate does, both tabs kept, the half
    # that took the space on screen. Posted: the divider's own release is
    # what calls this. The keyboard's steps start from a size already at
    # the minimum or more, and never reach it.
    edit(mcv,
         "  double new_start_size = initial_start_size_on_resize_.value() + resize_amount;\n"
         "\n"
         "  // If new_start_size is within the snap point sizes, update to the snap\n"
         "  // point.\n",
         "  double new_start_size = initial_start_size_on_resize_.value() + resize_amount;\n"
         "\n"
         "  // Loafer (LOAF-187): dragged well past a half's minimum, the divider\n"
         "  // lets that half go.\n"
         "  if (loafer::shell::AlwaysCustomFrame() && IsInSplitView()) {\n"
         "    constexpr int kLoaferReleaseMargin = 80;\n"
         "    const int min_size = GetMinViewSize(GetLocalBounds());\n"
         "    int going = -1;\n"
         "    if (new_start_size < min_size - kLoaferReleaseMargin) {\n"
         "      going = 0;\n"
         "    } else if (total_size - new_start_size < min_size - kLoaferReleaseMargin) {\n"
         "      going = 1;\n"
         "    }\n"
         "    loafer_going_ = going;\n"
         "    if (done_resizing && going >= 0) {\n"
         "      LoaferShowReleaseHint(-1);\n"
         "      initial_start_size_on_resize_ = std::nullopt;\n"
         "      content::WebContents* keep =\n"
         "          contents_container_views_[1 - going]->contents_view()->web_contents();\n"
         "      if (keep) {\n"
         "        base::SequencedTaskRunner::GetCurrentDefault()->PostTask(\n"
         "            FROM_HERE,\n"
         "            base::BindOnce(\n"
         "                [](base::WeakPtr<content::WebContents> keep) {\n"
         "                  tabs::TabInterface* tab =\n"
         "                      keep ? tabs::TabInterface::MaybeGetFromContents(keep.get())\n"
         "                           : nullptr;\n"
         "                  BrowserWindowInterface* window =\n"
         "                      tab ? tab->GetBrowserWindowInterface() : nullptr;\n"
         "                  if (!window || !tab->GetSplit()) {\n"
         "                    return;\n"
         "                  }\n"
         "                  TabStripModel* model = window->GetTabStripModel();\n"
         "                  model->RemoveSplit(*tab->GetSplit());\n"
         "                  const int index = model->GetIndexOfTab(tab);\n"
         "                  if (index != TabStripModel::kNoTab) {\n"
         "                    model->ActivateTabAt(index);\n"
         "                  }\n"
         "                },\n"
         "                keep->GetWeakPtr()));\n"
         "      }\n"
         "      return;\n"
         "    }\n"
         "  }\n"
         "\n"
         "  // If new_start_size is within the snap point sizes, update to the snap\n"
         "  // point.\n",
         "multi contents view: the divider to the edge ends the split")
    # The hint after the resize: the ratio change it makes has the scrim
    # controller (ScrimViewController::OnSplitTabChanged) set every scrim
    # again, to a blocked tab's.
    edit(mcv,
         "  delegate_->ResizeWebContents(\n"
         "      CalculateRatioWithSnapPoints(new_start_size, total_size), done_resizing);\n",
         "  delegate_->ResizeWebContents(\n"
         "      CalculateRatioWithSnapPoints(new_start_size, total_size), done_resizing);\n"
         "  // Loafer (LOAF-187): after the resize, which sets the scrims again.\n"
         "  LoaferShowReleaseHint(done_resizing ? -1 : loafer_going_);\n"
         "  loafer_going_ = -1;\n",
         "multi contents view: the hint after the resize")
    edit(mcv,
         "double MultiContentsView::CalculateRatioWithSnapPoints(\n",
         "void MultiContentsView::LoaferShowReleaseHint(int half) {\n"
         "  for (int i = 0; i < 2; ++i) {\n"
         "    ScrimView* scrim = contents_container_views_[i]->contents_scrim_view();\n"
         "    if (i == half) {\n"
         "      scrim->SetVisible(true);\n"
         "    } else if (i == loafer_release_hint_) {\n"
         "      // Back to what ScrimViewController shows: a blocked tab's scrim.\n"
         "      content::WebContents* contents =\n"
         "          contents_container_views_[i]->contents_view()->web_contents();\n"
         "      const tabs::TabInterface* tab =\n"
         "          contents ? tabs::TabInterface::MaybeGetFromContents(contents)\n"
         "                   : nullptr;\n"
         "      scrim->SetVisible(tab && tab->IsBlocked());\n"
         "    }\n"
         "  }\n"
         "  loafer_release_hint_ = half;\n"
         "}\n"
         "\n"
         "double MultiContentsView::CalculateRatioWithSnapPoints(\n",
         "multi contents view: the release hint")
    edit(mcv,
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "base/functional/bind.h"\n'
         '#include "base/task/sequenced_task_runner.h"\n'
         '#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"\n'
         '#include "chrome/browser/ui/tabs/tab_strip_model.h"\n',
         "multi contents view: release includes")
    mcvh = frame + "multi_contents_view.h"
    edit(mcvh,
         "  std::optional<int> initial_start_size_on_resize_;\n",
         "  std::optional<int> initial_start_size_on_resize_;\n"
         "  // Loafer (LOAF-187): the half a drag of the divider past the edge would\n"
         "  // let go, -1 for none -- its scrim shown as the hint -- and the one\n"
         "  // the current step found, shown once the resize is done.\n"
         "  void LoaferShowReleaseHint(int half);\n"
         "  int loafer_release_hint_ = -1;\n"
         "  int loafer_going_ = -1;\n",
         "multi contents view: release hint members")
    edit(mcvh,
         "  MultiContentsViewDropTargetController& drop_target_controller() const;\n",
         "  MultiContentsViewDropTargetController& drop_target_controller() const;\n"
         "  // Loafer: the drop target, shown for the sidebar's tab drags\n"
         "  // (LOAF-112), which never pass through the controller.\n"
         "  MultiContentsDropTargetView* loafer_drop_target_view() const {\n"
         "    return drop_target_view_;\n"
         "  }\n",
         "multi contents view: drop target accessor")

    # No separator line beside a drop target: the gap is the space colour.
    for side, name in (("START", "leading"), ("END", "trailing")):
        edit(mcv,
             "  const bool should_show_%s =\n"
             "      drop_target_view_->side() == MultiContentsDropTargetView::DropSide::%s;\n"
             % (name, side),
             "  const bool should_show_%s =\n"
             "      !loafer::shell::AlwaysCustomFrame() &&\n"
             "      drop_target_view_->side() == MultiContentsDropTargetView::DropSide::%s;\n"
             % (name, side),
             "multi contents view: no %s separator" % name)

    # 1b. The drop target, as a card of the page's kind beside it: flush
    #     with the margin, the margin's gap to the page, the page's corners,
    #     dressed as the sidebar's own drop slot. (First the sidebar's
    #     selected-row pill: 72% white on a light space, a near-white card
    #     on a green space that didn't match it.)
    mdt = frame + "multi_contents_drop_target_view.cc"
    edit(mdt,
         '#include "chrome/app/vector_icons/vector_icons.h"\n',
         '#include "chrome/app/vector_icons/vector_icons.h"\n'
         '#include <algorithm>\n'
         '#include <memory>\n'
         '\n'
         '#include "base/i18n/rtl.h"\n'
         '#include "cc/paint/paint_flags.h"\n'
         '#include "cc/paint/path_effect.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "ui/color/color_id.h"\n'
         '#include "ui/color/color_provider.h"\n'
         '#include "ui/gfx/color_utils.h"\n'
         '#include "ui/gfx/geometry/rect_f.h"\n',
         "drop target: include")
    edit(mdt,
         "constexpr gfx::Insets kInnerContainerMargins = gfx::Insets::VH(24, 10);\n"
         "\n"
         "}  // namespace\n",
         "constexpr gfx::Insets kInnerContainerMargins = gfx::Insets::VH(24, 10);\n"
         "\n"
         "// Loafer (LOAF-112): the sidebar's own drop slot (.tab.drop-slot in\n"
         "// sidebar.css), so a drop on the page reads as one in the sidebar: the\n"
         "// sidebar's text colour at 14% over the space colour, a 1.5 px dashed\n"
         "// outline of that text colour 2 px inside the edge, and the page's\n"
         "// corners. The colours are the window's menu colours -- the space and\n"
         "// the sidebar's text, where the window is space-coloured.\n"
         "class LoaferDropSlotBackground : public views::Background {\n"
         " public:\n"
         "  void Paint(gfx::Canvas* canvas, views::View* view) const override {\n"
         "    const ui::ColorProvider* colors = view->GetColorProvider();\n"
         "    if (!colors) {\n"
         "      return;\n"
         "    }\n"
         "    const SkColor space = colors->GetColor(ui::kColorMenuBackground);\n"
         "    const SkColor on = colors->GetColor(ui::kColorMenuItemForeground);\n"
         "    const float radius = loafer::shell::ContentCornerRadius();\n"
         "    const gfx::RectF bounds(view->GetLocalBounds());\n"
         "    cc::PaintFlags fill;\n"
         "    fill.setAntiAlias(true);\n"
         "    fill.setColor(color_utils::AlphaBlend(on, space, 0.14f));\n"
         "    canvas->DrawRoundRect(bounds, radius, fill);\n"
         "    constexpr float kWidth = 1.5f;\n"
         "    constexpr float kInset = 2.0f;\n"
         "    const float kDash[] = {3 * kWidth, 3 * kWidth};\n"
         "    cc::PaintFlags dash;\n"
         "    dash.setAntiAlias(true);\n"
         "    dash.setStyle(cc::PaintFlags::kStroke_Style);\n"
         "    dash.setStrokeWidth(kWidth);\n"
         "    dash.setColor(on);\n"
         "    dash.setPathEffect(cc::PathEffect::MakeDash(kDash, 2, 0));\n"
         "    gfx::RectF line = bounds;\n"
         "    line.Inset(kInset + kWidth / 2);\n"
         "    canvas->DrawRoundRect(line, std::max(0.f, radius - kInset), dash);\n"
         "  }\n"
         "};\n"
         "\n"
         "}  // namespace\n",
         "drop target: the sidebar's drop slot")
    edit(mdt,
         "  inner_container->SetBackground(views::CreateLayerBasedRoundedBackground(\n"
         "      ui::kColorSysSurface3, gfx::RoundedCornersF(kInnerCornerRadius)));\n",
         "  // Loafer: the sidebar's drop slot, with the page's corners (LOAF-112).\n"
         "  const bool loafer = loafer::shell::AlwaysCustomFrame();\n"
         "  if (loafer) {\n"
         "    inner_container->SetBackground(\n"
         "        std::make_unique<LoaferDropSlotBackground>());\n"
         "  } else {\n"
         "    inner_container->SetBackground(views::CreateLayerBasedRoundedBackground(\n"
         "        ui::kColorSysSurface3, gfx::RoundedCornersF(kInnerCornerRadius)));\n"
         "  }\n",
         "drop target: Loafer card")
    edit(mdt,
         "      ui::kColorSysPrimary, kIconSize));\n",
         "      loafer ? ui::kColorMenuItemForeground : ui::kColorSysPrimary,\n"
         "      kIconSize));\n",
         "drop target: Loafer icon colour")
    edit(mdt,
         "  label_->SetEnabledColor(ui::kColorSysPrimary);\n",
         "  label_->SetEnabledColor(loafer ? ui::kColorMenuItemForeground\n"
         "                                 : ui::kColorSysPrimary);\n",
         "drop target: Loafer label colour")
    edit(mdt,
         "          : views::LayoutAlignment::kCenter);\n"
         "\n"
         "  UpdateVisibility(true);\n"
         "}\n",
         "          : views::LayoutAlignment::kCenter);\n"
         "\n"
         "  // Loafer: flush with the page's card on the outside, the margin's gap\n"
         "  // on the side facing the page, as between a split's halves.\n"
         "  if (loafer::shell::AlwaysCustomFrame()) {\n"
         "    const int gap = loafer::shell::ContentMargin();\n"
         "    gfx::Insets margins;\n"
         "    if (side == DropSide::BOTTOM) {\n"
         "      margins.set_top(gap);\n"
         "    } else if ((side == DropSide::START) != base::i18n::IsRTL()) {\n"
         "      margins.set_right(gap);\n"
         "    } else {\n"
         "      margins.set_left(gap);\n"
         "    }\n"
         "    static_cast<views::FlexLayout*>(GetLayoutManager())\n"
         "        ->SetInteriorMargin(margins);\n"
         "  }\n"
         "\n"
         "  UpdateVisibility(true);\n"
         "}\n",
         "drop target: flush, the margin's gap")

    # 2. The halves: no padding, outline or mini toolbar.
    ccv = frame + "contents_container_view.cc"
    edit(ccv,
         '#include "chrome/browser/ui/views/frame/contents_container_outline.h"\n',
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n'
         '#include "chrome/browser/ui/views/frame/contents_container_outline.h"\n',
         "contents container: include")
    edit(ccv,
         "  const bool split_changed = is_in_split != is_in_split_;\n"
         "  is_in_split_ = is_in_split;\n"
         "\n"
         "  if (!is_in_split) {\n",
         "  const bool split_changed = is_in_split != is_in_split_;\n"
         "  is_in_split_ = is_in_split;\n"
         "\n"
         "  // Loafer: a half is dressed as the single page is -- no padding,\n"
         "  // outline or mini toolbar; nothing marks the active one\n"
         "  // (2026-09-28, LOAF-112).\n"
         "  if (!is_in_split || loafer::shell::AlwaysCustomFrame()) {\n",
         "contents container: no split dress")
    # 2b. Docked DevTools beside the page, on the window (LOAF-292): the page
    #     gives up the margin on DevTools' side, so the window shows between
    #     them, and keeps all four rounded corners. DevTools keeps its whole
    #     area -- it measures where the page sits inside it, and moving it
    #     would move the page with it -- and draws nothing there but its own
    #     cards (gen-devtools.py, page_colors.cc's DevToolsCss).
    edit(ccv,
         "  ApplyDevToolsContentsResizingStrategy(strategy_, full_contents_bounds,\n"
         "                                        &devtools_bounds,\n"
         "                                        &non_devtools_contents_bounds);\n",
         "  ApplyDevToolsContentsResizingStrategy(strategy_, full_contents_bounds,\n"
         "                                        &devtools_bounds,\n"
         "                                        &non_devtools_contents_bounds);\n"
         "  // Loafer (LOAF-292): docked DevTools a margin apart from the page --\n"
         "  // when the page is beside it, filling its side. In device mode it is\n"
         "  // an emulated screen inside DevTools' area, inset all round, and keeps\n"
         "  // its size: cut, it lost 14px at its right edge (LOAF-295).\n"
         "  if (loafer::shell::AlwaysCustomFrame() && devtools_web_view_->GetVisible() &&\n"
         "      !strategy_.hide_inspected_contents() &&\n"
         "      non_devtools_contents_bounds != full_contents_bounds) {\n"
         "    const int m = loafer::shell::ContentMargin();\n"
         "    gfx::Rect& page = non_devtools_contents_bounds;\n"
         "    const gfx::Rect& full = full_contents_bounds;\n"
         "    const bool full_height = page.y() == full.y() && page.bottom() == full.bottom();\n"
         "    const bool full_width = page.x() == full.x() && page.right() == full.right();\n"
         "    if (full_height && page.x() == full.x() && page.right() < full.right()) {\n"
         "      page.set_width(std::max(0, page.width() - m));\n"
         "    } else if (full_width && page.y() == full.y() && page.bottom() < full.bottom()) {\n"
         "      page.set_height(std::max(0, page.height() - m));\n"
         "    } else if (full_height && page.right() == full.right() && page.x() > full.x()) {\n"
         "      page.Inset(gfx::Insets::TLBR(0, std::min(m, page.width()), 0, 0));\n"
         "    }\n"
         "  }\n",
         "contents container: DevTools a margin apart")
    edit(ccv,
         "  const bool devtools_in_upper_left =\n"
         "      devtools_web_view_->GetVisible() &&\n",
         "  // Loafer (LOAF-292): the page is a card of its own beside DevTools,\n"
         "  // all four corners rounded.\n"
         "  const bool devtools_beside = devtools_web_view_->GetVisible() &&\n"
         "                               !loafer::shell::AlwaysCustomFrame();\n"
         "  const bool devtools_in_upper_left =\n"
         "      devtools_beside &&\n",
         "contents container: page corners (upper left)")
    edit(ccv,
         "  const bool devtools_in_upper_right =\n"
         "      devtools_web_view_->GetVisible() &&\n",
         "  const bool devtools_in_upper_right =\n"
         "      devtools_beside &&\n",
         "contents container: page corners (upper right)")
    edit(ccv,
         "  const bool devtools_in_lower_left =\n"
         "      devtools_web_view_->GetVisible() &&\n",
         "  const bool devtools_in_lower_left =\n"
         "      devtools_beside &&\n",
         "contents container: page corners (lower left)")
    edit(ccv,
         "  const bool devtools_in_lower_right =\n"
         "      devtools_web_view_->GetVisible() &&\n",
         "  const bool devtools_in_lower_right =\n"
         "      devtools_beside &&\n",
         "contents container: page corners (lower right)")

    # 3. The divider: the margin's width -- set as its preferred size when
    #    its layout changes, and again when the margin does (LOAF-250).
    edit(frame + "multi_contents_resize_area.h",
         '  void SetVisible(bool visible) override;\n'
         '\n'
         ' private:\n',
         '  void SetVisible(bool visible) override;\n'
         '\n'
         '  // Loafer (LOAF-250): the margin around the page changed; its width\n'
         '  // follows (BrowserView::LoaferContentMarginChanged).\n'
         '  void LoaferMarginChanged() { OnLayoutUpdated(); }\n'
         '\n'
         ' private:\n',
         "resize area: follows the margin")
    mra = frame + "multi_contents_resize_area.cc"
    edit(mra,
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n',
         '#include "chrome/browser/ui/color/chrome_color_id.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "resize area: include")
    edit(mra,
         "  gfx::Size resize_handle_preferred_size(kHandleResizeAxisSize,\n"
         "                                         kHandleOffAxisSize);\n",
         "  // Loafer: twice as long, and in a selected row's colour (Loafer's\n"
         "  // colour mixer): Chromium's was all but invisible (LOAF-175).\n"
         "  gfx::Size resize_handle_preferred_size(\n"
         "      kHandleResizeAxisSize,\n"
         "      loafer::shell::AlwaysCustomFrame() ? 2 * kHandleOffAxisSize\n"
         "                                         : kHandleOffAxisSize);\n",
         "resize area: a longer grip")
    edit(mra,
         "  gfx::Size preferred_size(kHandleResizeAxisSize + kHandleResizeAxisPadding,\n"
         "                           kHandleOffAxisSize);\n",
         "  // Loafer: as wide as the margin, so the gap between the two cards is\n"
         "  // the divider, grabbed anywhere in it (LOAF-112).\n"
         "  gfx::Size preferred_size(\n"
         "      loafer::shell::AlwaysCustomFrame()\n"
         "          ? loafer::shell::ContentMargin()\n"
         "          : kHandleResizeAxisSize + kHandleResizeAxisPadding,\n"
         "      kHandleOffAxisSize);\n",
         "resize area: the margin's width")

    # 4. Top/bottom splits (2026-09-28, LOAF-110): kSplitViewHorizontal
    #    is enabled by default upstream since M155, and M159 removed the flag:
    #    horizontal splits are always on, so nothing to edit.


if __name__ == "__main__":
    main()
