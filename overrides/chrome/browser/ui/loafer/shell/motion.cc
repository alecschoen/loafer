#include "chrome/browser/ui/loafer/shell/motion.h"

#include <algorithm>
#include <string>

#include "base/command_line.h"
#include "base/strings/string_number_conversions.h"
#include "content/public/browser/web_ui_data_source.h"
#include "ui/gfx/animation/animation.h"

namespace loafer::motion {

bool On() {
  return Scale() > 0;
}

bool Reduced() {
  return gfx::Animation::PrefersReducedMotion();
}

double Scale() {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (command_line.HasSwitch("loafer-no-animations")) {
    return 0;
  }
  double scale = 1;
  if (base::StringToDouble(
          command_line.GetSwitchValueASCII("loafer-motion-scale"), &scale) &&
      scale >= 0) {
    return scale;
  }
  return 1;
}

base::TimeDelta Duration(base::TimeDelta full) {
  const base::TimeDelta length = Reduced() ? std::min(full, kReduced) : full;
  return length * Scale();
}

void AddToSource(content::WebUIDataSource* source) {
  source->AddDouble("loaferMotionScale", Scale());
}

}  // namespace loafer::motion
