#!/usr/bin/env python3
"""The touchpad swipe back and forward slides the page, the previous page's
picture underneath (LOAF-345).

  gen-swipe-nav.py <chromium work tree>

The slide itself is Loafer's own, a new file:
overrides/content/browser/web_contents/aura/loafer_swipe_nav.{h,cc}. Here:

  - content/browser/BUILD.gn: those two files, beside GestureNavSimple (and
    taken out with it where there's no Aura).
  - web_contents_view_aura.{h,cc}: with Loafer's shell on (not
    --disable-features=LoaferShell), LoaferSwipeNav is the page's
    OverscrollControllerDelegate instead of GestureNavSimple's arrow bubble;
    it goes when overscroll is switched off (Settings' "Swipe to go back and
    forward"), as the bubble does.
  - overscroll_controller.cc, overscroll_controller_delegate.{h,cc}: the
    controller completes a swipe on the fingers lifting past 30% of the
    *display's* width, the fling's speed only looked at on a path a
    touchpad fling never reaches (the fling start resets the mode first).
    It now asks the delegate first, with the distance and the fling's
    speed: Loafer's goes by 40% of the page's width, or a flick. The
    default, nullopt, keeps Chromium's rule.
  - Natural scrolling off reverses the scroll and so Chromium's back and
    forward (fingers to the right went forward). Wayland says which way the
    scroll runs against the fingers (wl_pointer.axis_relative_direction,
    version 9, which Chromium binds and ignored with NOTIMPLEMENTED):
    wayland_pointer.cc (linux/gen-swipe-nav.py, patches/30-linux) hands
    it to a small global in ui/events (base_event_utils, here), which the
    slide reads as a swipe starts.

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
        sys.exit("usage: gen-swipe-nav.py <chromium_src_root>")
    root = sys.argv[1]

    gn = root + "/content/browser/BUILD.gn"
    edit(gn,
         '    "web_contents/aura/gesture_nav_simple.cc",\n'
         '    "web_contents/aura/gesture_nav_simple.h",\n',
         '    "web_contents/aura/gesture_nav_simple.cc",\n'
         '    "web_contents/aura/gesture_nav_simple.h",\n'
         '    "web_contents/aura/loafer_swipe_nav.cc",  # Loafer (LOAF-345)\n'
         '    "web_contents/aura/loafer_swipe_nav.h",\n',
         "BUILD.gn: the slide's sources")
    edit(gn,
         '      "web_contents/aura/gesture_nav_simple.h",\n'
         '      "web_contents/web_contents_view_aura.cc",\n',
         '      "web_contents/aura/gesture_nav_simple.h",\n'
         '      "web_contents/aura/loafer_swipe_nav.cc",\n'
         '      "web_contents/aura/loafer_swipe_nav.h",\n'
         '      "web_contents/web_contents_view_aura.cc",\n',
         "BUILD.gn: none without Aura")

    v = root + "/content/browser/web_contents/web_contents_view_aura."
    edit(v + "h",
         "class GestureNavSimple;\n",
         "class GestureNavSimple;\n"
         "class LoaferSwipeNav;\n",
         "view: declared")
    edit(v + "h",
         "  std::unique_ptr<GestureNavSimple> gesture_nav_simple_;\n",
         "  std::unique_ptr<GestureNavSimple> gesture_nav_simple_;\n"
         "\n"
         "  // Loafer (LOAF-345): the swipe's slide, in GestureNavSimple's place\n"
         "  // with Loafer's shell on.\n"
         "  std::unique_ptr<LoaferSwipeNav> loafer_swipe_nav_;\n",
         "view: the slide's member")
    edit(v + "cc",
         '#include "content/browser/web_contents/aura/gesture_nav_simple.h"\n',
         '#include "content/browser/web_contents/aura/gesture_nav_simple.h"\n'
         '#include "content/browser/web_contents/aura/loafer_swipe_nav.h"\n',
         "view: include")
    edit(v + "cc",
         "  if (!base::FeatureList::IsEnabled(features::kOverscrollHistoryNavigation))\n"
         "    return;\n"
         "\n"
         "  if (!gesture_nav_simple_)\n",
         "  if (!base::FeatureList::IsEnabled(features::kOverscrollHistoryNavigation))\n"
         "    return;\n"
         "\n"
         "  // Loafer (LOAF-345): with Loafer's shell on, the page slides with the\n"
         "  // fingers instead of the arrow bubble.\n"
         "  if (LoaferSwipeNav::Wanted()) {\n"
         "    if (!loafer_swipe_nav_) {\n"
         "      loafer_swipe_nav_ = std::make_unique<LoaferSwipeNav>(web_contents_);\n"
         "    }\n"
         "    if (view) {\n"
         "      view->overscroll_controller()->set_delegate(\n"
         "          loafer_swipe_nav_->GetWeakPtr());\n"
         "    }\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  if (!gesture_nav_simple_)\n",
         "view: the slide installed")
    edit(v + "cc",
         "  if (enabled)\n"
         "    InstallOverscrollControllerDelegate(view);\n"
         "  else\n"
         "    gesture_nav_simple_.reset();\n",
         "  if (enabled) {\n"
         "    InstallOverscrollControllerDelegate(view);\n"
         "  } else {\n"
         "    gesture_nav_simple_.reset();\n"
         "    loafer_swipe_nav_.reset();  // Loafer (LOAF-345)\n"
         "  }\n",
         "view: the slide goes with overscroll")

    rh = root + "/content/browser/renderer_host/overscroll_controller"
    edit(rh + "_delegate.h",
         "  virtual std::optional<float> GetMaxOverscrollDelta() const = 0;\n",
         "  virtual std::optional<float> GetMaxOverscrollDelta() const = 0;\n"
         "\n"
         "  // Loafer (LOAF-345): asked as the gesture ends -- the fingers lift (the\n"
         "  // fling starts), its momentum ends, a mouse move -- whether the\n"
         "  // overscroll completes, from its |distance| in dips (the start\n"
         "  // threshold included) and the fling's |speed| along it in dips/s (0\n"
         "  // without one). nullopt leaves it to the controller's own rule, a share\n"
         "  // of the display's size.\n"
         "  virtual std::optional<bool> LoaferShouldComplete(float distance,\n"
         "                                                   float speed) const;\n",
         "overscroll delegate: asked to complete")
    edit(rh + "_delegate.cc",
         "OverscrollControllerDelegate::~OverscrollControllerDelegate() = default;\n",
         "OverscrollControllerDelegate::~OverscrollControllerDelegate() = default;\n"
         "\n"
         "std::optional<bool> OverscrollControllerDelegate::LoaferShouldComplete(\n"
         "    float distance,\n"
         "    float speed) const {\n"
         "  return std::nullopt;\n"
         "}\n",
         "overscroll delegate: Chromium's rule by default")
    edit(rh + ".cc",
         "  const gfx::Size size = delegate_->GetDisplaySize();\n"
         "  if (size.IsEmpty()) {\n"
         "    return false;\n"
         "  }\n",
         "  // Loafer (LOAF-345): the delegate may judge by the page's own width and\n"
         "  // the fling's speed rather than by the display's width alone.\n"
         "  {\n"
         "    const bool horizontal = overscroll_mode_ == OVERSCROLL_WEST ||\n"
         "                            overscroll_mode_ == OVERSCROLL_EAST;\n"
         "    float speed = 0.f;\n"
         "    if (event.GetType() == blink::WebInputEvent::Type::kGestureFlingStart) {\n"
         "      const blink::WebGestureEvent& fling =\n"
         "          static_cast<const blink::WebGestureEvent&>(event);\n"
         "      speed = fabs(horizontal ? fling.data.fling_start.velocity_x\n"
         "                              : fling.data.fling_start.velocity_y);\n"
         "    }\n"
         "    const std::optional<bool> complete = delegate_->LoaferShouldComplete(\n"
         "        fabs(horizontal ? overscroll_delta_x_ : overscroll_delta_y_), speed);\n"
         "    if (complete) {\n"
         "      return *complete;\n"
         "    }\n"
         "  }\n"
         "\n"
         "  const gfx::Size size = delegate_->GetDisplaySize();\n"
         "  if (size.IsEmpty()) {\n"
         "    return false;\n"
         "  }\n",
         "overscroll controller: the delegate decides")

    ev = root + "/ui/events/base_event_utils."
    edit(ev + "h",
         "#include <stdint.h>\n"
         "\n",
         "#include <stdint.h>\n"
         "\n"
         "#include <optional>\n"
         "\n",
         "events: include")
    edit(ev + "h",
         "EVENTS_BASE_EXPORT void ValidateEventTimeClock(base::TimeTicks* timestamp);\n",
         "EVENTS_BASE_EXPORT void ValidateEventTimeClock(base::TimeTicks* timestamp);\n"
         "\n"
         "// Loafer (LOAF-345): whether the last horizontal scroll ran against the\n"
         "// fingers -- true for Wayland's \"inverted\" (natural scrolling), false for\n"
         "// \"identical\" -- from wl_pointer.axis_relative_direction; nullopt while no\n"
         "// compositor has said. The touchpad swipe's back and forward go by the\n"
         "// fingers (content's LoaferSwipeNav). UI thread only.\n"
         "EVENTS_BASE_EXPORT void SetLoaferHorizontalScrollInverted(bool inverted);\n"
         "EVENTS_BASE_EXPORT std::optional<bool> LoaferHorizontalScrollInverted();\n",
         "events: the scroll's direction declared")
    edit(ev + "cc",
         "void ValidateEventTimeClock(base::TimeTicks* timestamp) {\n",
         "namespace {\n"
         "std::optional<bool> g_loafer_horizontal_scroll_inverted;\n"
         "}  // namespace\n"
         "\n"
         "void SetLoaferHorizontalScrollInverted(bool inverted) {\n"
         "  g_loafer_horizontal_scroll_inverted = inverted;\n"
         "}\n"
         "\n"
         "std::optional<bool> LoaferHorizontalScrollInverted() {\n"
         "  return g_loafer_horizontal_scroll_inverted;\n"
         "}\n"
         "\n"
         "void ValidateEventTimeClock(base::TimeTicks* timestamp) {\n",
         "events: the scroll's direction kept")


if __name__ == "__main__":
    main()
