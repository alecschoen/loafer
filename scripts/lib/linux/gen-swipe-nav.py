#!/usr/bin/env python3
"""The touchpad swipe on Wayland: which way the scroll runs (LOAF-345).

  linux/gen-swipe-nav.py <chromium work tree>

Natural scrolling off reverses the scroll and so Chromium's back and forward.
Wayland says which way the scroll runs against the fingers
(wl_pointer.axis_relative_direction, version 9, which Chromium binds and
ignored with NOTIMPLEMENTED): wayland_pointer.cc hands it to the small global
in ui/events (base_event_utils, gen-swipe-nav.py), which the slide reads as a
swipe starts. Split out of gen-swipe-nav.py (LOAF-464).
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
        sys.exit("usage: linux/gen-swipe-nav.py <chromium_src_root>")
    root = sys.argv[1]

    edit(root + "/ui/ozone/platform/wayland/host/wayland_pointer.cc",
         "void WaylandPointer::OnAxisRelativeDirection(void* data,\n"
         "                                             wl_pointer* obj,\n"
         "                                             uint32_t axis,\n"
         "                                             uint32_t direction) {\n"
         "  NOTIMPLEMENTED_LOG_ONCE();\n"
         "}\n",
         "void WaylandPointer::OnAxisRelativeDirection(void* data,\n"
         "                                             wl_pointer* obj,\n"
         "                                             uint32_t axis,\n"
         "                                             uint32_t direction) {\n"
         "  // Loafer (LOAF-345): sent in the frame, before its axis events. Only\n"
         "  // the horizontal axis matters: the touchpad swipe's back and forward\n"
         "  // go by the fingers, which natural scrolling off runs the scroll\n"
         "  // against.\n"
         "  if (axis == WL_POINTER_AXIS_HORIZONTAL_SCROLL) {\n"
         "    SetLoaferHorizontalScrollInverted(\n"
         "        direction == WL_POINTER_AXIS_RELATIVE_DIRECTION_INVERTED);\n"
         "  }\n"
         "}\n",
         "wayland: the scroll's direction")


if __name__ == "__main__":
    main()
