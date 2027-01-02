#include "chrome/browser/ui/views/frame/loafer_settings_host_win.h"

#include "ui/gfx/geometry/insets.h"
#include "ui/views/widget/desktop_aura/desktop_native_widget_aura.h"
#include "ui/views/widget/desktop_aura/desktop_window_tree_host_win.h"

namespace {

class LoaferSettingsHostWin : public views::DesktopWindowTreeHostWin {
 public:
  using DesktopWindowTreeHostWin::DesktopWindowTreeHostWin;

 protected:
  // Where the page ends and the border begins: at the sides and the bottom,
  // where Windows leaves its border see-through. None at the top, where it
  // would draw a title bar: that edge is the page's own (HitTest). Maximised
  // and fullscreen are Chromium's to say, as for any window without a frame.
  bool GetClientAreaInsets(gfx::Insets* insets,
                           int frame_thickness) const override {
    if (IsMaximized() || IsFullscreen()) {
      return false;
    }
    *insets = gfx::Insets::TLBR(0, frame_thickness, frame_thickness,
                                frame_thickness);
    return true;
  }

  // Windows' frame with the page's own buttons. Asked otherwise, Windows says
  // the top right corner is its close button, and it can't be pulled.
  views::FrameMode GetFrameMode() const override {
    return views::FrameMode::SYSTEM_DRAWN_NO_CONTROLS;
  }
};

}  // namespace

void UseWindowsBorder(views::Widget* widget,
                      views::Widget::InitParams* params) {
  params->opacity = views::Widget::InitParams::WindowOpacity::kOpaque;
  // Both go with the native window, as the ones Widget makes by itself do.
  auto* native_widget = new views::DesktopNativeWidgetAura(widget);
  params->native_widget = native_widget;
  params->desktop_window_tree_host =
      new LoaferSettingsHostWin(widget, native_widget);
}
