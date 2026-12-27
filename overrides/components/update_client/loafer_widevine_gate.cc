#include "components/update_client/loafer_widevine_gate.h"

#include <atomic>

#include "components/update_client/activity_data_service.h"
#include "components/update_client/protocol_definition.h"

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

std::string MajorOnly(const std::string& version) {
  return version.substr(0, version.find('.')) + ".0.0.0";
}

bool PingsAllowed() {
  return false;
}

void TrimRequest(protocol_request::Request& request) {
  request.updaterversion = MajorOnly(request.updaterversion);
  request.prodversion = MajorOnly(request.prodversion);
  request.domain_joined.reset();
  request.os.version.clear();
  request.os.service_pack.clear();
  request.os.device_form_factor.clear();
  for (protocol_request::App& app : request.apps) {
    app.lang.clear();
    app.brand_code.clear();
    app.install_date = kDateUnknown;
    app.install_id.clear();
    app.cohort.clear();
    app.cohort_hint.clear();
    app.cohort_name.clear();
    app.ping.reset();
  }
}

}  // namespace update_client::loafer
