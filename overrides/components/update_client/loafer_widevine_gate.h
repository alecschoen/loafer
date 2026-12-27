// Loafer (LOAF-8): the component updater's one opening, for the Widevine CDM.
//
// ungoogled-chromium's block-requests.patch stops every update check the
// component updater would send (update_checker.cc), so nothing talks to
// Google (LOAF-164). That stays for every component but one: a check may go
// out only when it asks about the Widevine CDM alone, and only as the user's
// choice allows -- set from the browser (component_updater's
// widevine_cdm_component_installer.cc, from Settings > Privacy).

#ifndef COMPONENTS_UPDATE_CLIENT_LOAFER_WIDEVINE_GATE_H_
#define COMPONENTS_UPDATE_CLIENT_LOAFER_WIDEVINE_GATE_H_

#include <string>
#include <vector>

namespace update_client::protocol_request {
struct Request;
}

namespace update_client::loafer {

// The Widevine CDM's component id.
inline constexpr char kWidevineCdmId[] = "oimompecagnajdejgnnjijobebaeigek";

// The user's choice; the values are the stored pref's (Settings' radios),
// the same as the Chrome Web Store's (extensions/browser/loafer_webstore_mode.h).
enum class WidevineUpdates : int {
  kOff = 0,        // no check, ever
  kAutomatic = 1,  // Loafer's own schedule, and checks asked for
  kOnRequest = 2,  // only checks the user asks for (foreground)
};

void SetWidevineUpdates(WidevineUpdates updates);
WidevineUpdates GetWidevineUpdates();

// Whether an update check for |ids| may go out: the Widevine CDM alone, when
// automatic, or when on request and the user asked (|is_foreground|).
bool UpdateCheckAllowed(const std::vector<std::string>& ids,
                        bool is_foreground);

// What a check says (LOAF-634). Google needs the CDM's version, and the
// system, the architecture and the Chromium it is for, to pick the file. Taken
// out: the system's own version (on Linux the kernel's, down to who built it),
// the language, the day of the last check, the day it was installed, the group
// Google put this copy in, and Chromium's exact version.
void TrimRequest(protocol_request::Request& request);

// "159.0.8154.112" as "159.0.0.0".
std::string MajorOnly(const std::string& version);

// Whether Google hears how a download went: never (LOAF-634).
bool PingsAllowed();

}  // namespace update_client::loafer

#endif  // COMPONENTS_UPDATE_CLIENT_LOAFER_WIDEVINE_GATE_H_
