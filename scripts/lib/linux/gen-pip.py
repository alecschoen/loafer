#!/usr/bin/env python3
"""Picture-in-picture on Wayland: a resize keeps the video's shape (LOAF-116).

  linux/gen-pip.py <chromium work tree>

Split out of gen-pip.py (LOAF-464), which keeps the rest of picture-in-
picture. Every edit is anchored on the post-ungoogled text; a missing anchor
is an error, not a silent skip.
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
        sys.exit("usage: linux/gen-pip.py <chromium_src_root>")
    root = sys.argv[1]

    wayland_aspect_ratio(root)


def wayland_aspect_ratio(root):
    """Resizing keeps the video's shape (LOAF-116). Chromium asks the
    platform window for it (SetAspectRatio), which X11 and Windows do and
    Wayland never did: xdg-shell has no aspect ratio, so the client picks
    its size. During a compositor's interactive resize each configure is
    the size it would like; the side that moved furthest from where the
    resize began leads, and the other follows the ratio (as mpv does).
    KWin, like other compositors, keeps the size the client commits. The
    start is kept past the resize's end, so the configure that ends it is
    fitted the same way; min and max still hold."""
    host = root + "/ui/ozone/platform/wayland/host/"

    edit(host + "wayland_window.h",
         '#include "ui/gfx/geometry/rect.h"\n',
         '#include "ui/gfx/geometry/rect.h"\n'
         '#include "ui/gfx/geometry/size_f.h"\n',
         "wayland: includes")
    # M159 has WindowStates::is_resizing upstream, set from xdg-shell's
    # XDG_TOPLEVEL_STATE_RESIZING in xdg_toplevel.cc: nothing to add.
    upstream_resizing = "    bool is_resizing = false;\n" in open(
        host + "wayland_window.h", encoding="utf-8").read()
    if not upstream_resizing:
        edit(host + "wayland_window.h",
         "    bool is_suspended = false;\n"
         "    WindowTiledEdges tiled_edges;\n",
         "    bool is_suspended = false;\n"
         "    // Loafer (LOAF-116): an interactive resize is under way.\n"
         "    bool is_resizing = false;\n"
         "    WindowTiledEdges tiled_edges;\n",
         "wayland: resizing state")
    edit(host + "wayland_window.h",
         "  const gfx::Rect& restored_bounds_dip() const { return restored_bounds_dip_; }\n",
         "  const gfx::Rect& restored_bounds_dip() const { return restored_bounds_dip_; }\n"
         "\n"
         "  // Loafer (LOAF-116): set by SetAspectRatio, empty if none.\n"
         "  const gfx::SizeF& aspect_ratio() const { return aspect_ratio_; }\n",
         "wayland: aspect ratio accessor")
    edit(host + "wayland_window.h",
         "  // The bounds of the platform window before it went maximized or fullscreen in\n"
         "  // dip.\n"
         "  gfx::Rect restored_bounds_dip_;\n",
         "  // The bounds of the platform window before it went maximized or fullscreen in\n"
         "  // dip.\n"
         "  gfx::Rect restored_bounds_dip_;\n"
         "\n"
         "  // Loafer (LOAF-116): the ratio an interactive resize keeps.\n"
         "  gfx::SizeF aspect_ratio_;\n",
         "wayland: aspect ratio member")
    edit(host + "wayland_window.cc",
         "void WaylandWindow::SetAspectRatio(const gfx::SizeF& aspect_ratio) {\n"
         "  NOTIMPLEMENTED_LOG_ONCE();\n"
         "}\n",
         "void WaylandWindow::SetAspectRatio(const gfx::SizeF& aspect_ratio) {\n"
         "  // Loafer (LOAF-116): kept by WaylandToplevelWindow's interactive\n"
         "  // resizes; xdg-shell itself has no aspect ratio.\n"
         "  aspect_ratio_ = aspect_ratio;\n"
         "}\n",
         "wayland: SetAspectRatio stores it")

    if not upstream_resizing:
        edit(host + "xdg_toplevel.cc",
         "  window_states.is_activated =\n"
         "      CheckIfWlArrayHasValue(states, XDG_TOPLEVEL_STATE_ACTIVATED);\n",
         "  window_states.is_activated =\n"
         "      CheckIfWlArrayHasValue(states, XDG_TOPLEVEL_STATE_ACTIVATED);\n"
         "  // Loafer (LOAF-116).\n"
         "  window_states.is_resizing =\n"
         "      CheckIfWlArrayHasValue(states, XDG_TOPLEVEL_STATE_RESIZING);\n",
         "xdg toplevel: resizing state")

    top = host + "wayland_toplevel_window."
    edit(top + "h",
         "  bool pending_minimize_ = false;\n",
         "  bool pending_minimize_ = false;\n"
         "\n"
         "  // Loafer (LOAF-116): `proposed_dip`, a size the compositor asks for,\n"
         "  // fitted to aspect_ratio(): the side that moved furthest from\n"
         "  // `resize_start_size_dip_` leads.\n"
         "  gfx::Size FitToAspectRatio(const gfx::Size& proposed_dip) const;\n"
         "  // The content size, in the compositor's DIP, as the last interactive\n"
         "  // resize began; kept after it ends.\n"
         "  std::optional<gfx::Size> resize_start_size_dip_;\n"
         "  bool was_resizing_ = false;\n",
         "wayland toplevel: fit members")
    edit(top + "cc",
         "#include <string>\n",
         "#include <algorithm>\n"
         "#include <cmath>\n"
         "#include <string>\n",
         "wayland toplevel: includes")
    edit(top + "cc",
         '#include "ui/base/ui_base_features.h"\n',
         '#include "ui/base/ui_base_features.h"\n'
         '#include "ui/gfx/geometry/size_conversions.h"\n',
         "wayland toplevel: size conversions")
    edit(top + "cc",
         "  pending_configure_state_.tiled_edges = window_states.tiled_edges;\n"
         "  pending_configure_state_.window_state = window_state;\n",
         "  pending_configure_state_.tiled_edges = window_states.tiled_edges;\n"
         "  pending_configure_state_.window_state = window_state;\n"
         "\n"
         "  // Loafer (LOAF-116): where an interactive resize begins, in the\n"
         "  // compositor's units (DIP before the UI scale, no insets).\n"
         "  if (window_states.is_resizing && !was_resizing_) {\n"
         "    gfx::Rect content = GetBoundsInDIP();\n"
         "    content.Inset(delegate()->CalculateInsetsInDIP(window_state));\n"
         "    resize_start_size_dip_ =\n"
         "        gfx::ScaleToRoundedSize(content.size(), applied_state().ui_scale);\n"
         "  }\n"
         "  was_resizing_ = window_states.is_resizing;\n"
         "  const bool tiled =\n"
         "      window_states.tiled_edges.left || window_states.tiled_edges.right ||\n"
         "      window_states.tiled_edges.top || window_states.tiled_edges.bottom;\n"
         "  if (window_state == PlatformWindowState::kNormal && !tiled &&\n"
         "      !aspect_ratio().IsEmpty() && resize_start_size_dip_ &&\n"
         "      width_dip > 1 && height_dip > 1) {\n"
         "    const gfx::Size fitted = FitToAspectRatio({width_dip, height_dip});\n"
         "    width_dip = fitted.width();\n"
         "    height_dip = fitted.height();\n"
         "  }\n",
         "wayland toplevel: fit the configure")
    edit(top + "cc",
         "void WaylandToplevelWindow::SetOrigin(const gfx::Point& origin) {\n",
         "gfx::Size WaylandToplevelWindow::FitToAspectRatio(\n"
         "    const gfx::Size& proposed_dip) const {\n"
         "  const float ratio = aspect_ratio().width() / aspect_ratio().height();\n"
         "  const gfx::Size& from = *resize_start_size_dip_;\n"
         "  // A side the compositor does not move stays where it began, so the\n"
         "  // edge being dragged is the side that changed; from a corner, the one\n"
         "  // that changed more, against the fixed start so it doesn't flip.\n"
         "  const float moved_w =\n"
         "      from.width() > 0\n"
         "          ? std::abs(proposed_dip.width() - from.width()) /\n"
         "                static_cast<float>(from.width())\n"
         "          : 0.f;\n"
         "  const float moved_h =\n"
         "      from.height() > 0\n"
         "          ? std::abs(proposed_dip.height() - from.height()) /\n"
         "                static_cast<float>(from.height())\n"
         "          : 0.f;\n"
         "  gfx::SizeF size(proposed_dip.width(), proposed_dip.height());\n"
         "  if (moved_w >= moved_h) {\n"
         "    size.set_height(size.width() / ratio);\n"
         "  } else {\n"
         "    size.set_width(size.height() * ratio);\n"
         "  }\n"
         "  // Within the window's limits, keeping the ratio.\n"
         "  if (const auto min = delegate()->GetMinimumSizeForWindow()) {\n"
         "    const float grow = std::max(\n"
         "        {1.f, min->width() / std::max(size.width(), 1.f),\n"
         "         min->height() / std::max(size.height(), 1.f)});\n"
         "    size.Scale(grow);\n"
         "  }\n"
         "  if (const auto max = delegate()->GetMaximumSizeForWindow()) {\n"
         "    float shrink = 1.f;\n"
         "    if (max->width() > 0) {\n"
         "      shrink = std::min(shrink, max->width() / std::max(size.width(), 1.f));\n"
         "    }\n"
         "    if (max->height() > 0) {\n"
         "      shrink =\n"
         "          std::min(shrink, max->height() / std::max(size.height(), 1.f));\n"
         "    }\n"
         "    size.Scale(shrink);\n"
         "  }\n"
         "  return gfx::Size(std::max(1, static_cast<int>(std::round(size.width()))),\n"
         "                   std::max(1, static_cast<int>(std::round(size.height()))));\n"
         "}\n"
         "\n"
         "void WaylandToplevelWindow::SetOrigin(const gfx::Point& origin) {\n",
         "wayland toplevel: FitToAspectRatio")


if __name__ == "__main__":
    main()
