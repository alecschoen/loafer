#include "components/update_client/loafer_widevine_gate.h"

#include <atomic>

namespace update_client::loafer {

namespace {
std::atomic<int> g_updates{static_cast<int>(WidevineUpdates::kOff)};
}  // namespace

void SetWidevineUpdates(WidevineUpdates updates) {
  g_updates.store(static_cast<int>(updates));
}

WidevineUpdates GetWidevineUpdates() {
  return static_cast<WidevineUpdates>(g_updates.load());
}

bool UpdateCheckAllowed(const std::vector<std::string>& ids,
                        bool is_foreground) {
  if (ids.size() != 1 || ids[0] != kWidevineCdmId) {
    return false;
  }
  switch (GetWidevineUpdates()) {
    case WidevineUpdates::kAutomatic:
      return true;
    case WidevineUpdates::kOnRequest:
      return is_foreground;
    case WidevineUpdates::kOff:
      return false;
  }
  return false;
}

}  // namespace update_client::loafer
