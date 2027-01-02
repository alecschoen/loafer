// Harder to recognise (LOAF-629): the setting, the sites it is off for, and
// the secret each page's process gets. What it does to a picture is in
// third_party/blink/renderer/core/canvas_interventions/loafer_picture_noise.h.
#ifndef CHROME_BROWSER_UI_LOAFER_SHELL_RECOGNISE_H_
#define CHROME_BROWSER_UI_LOAFER_SHELL_RECOGNISE_H_

#include <string>
#include <string_view>

#include "base/functional/callback_forward.h"
#include "chrome/common/renderer_configuration.mojom-forward.h"

class GURL;
class PrefChangeRegistrar;
class PrefService;
class Profile;

namespace content {
class RenderProcessHost;
}

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer::recognise {

// Off by default: Settings > Privacy, "Make Loafer harder to recognise".
inline constexpr char kEnabledPref[] = "loafer.recognise.enabled";
// Sites it is off for, by registrable domain (or host): each true.
inline constexpr char kSitesOffPref[] = "loafer.recognise.sites_off";

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);

// How a site is named here: its registrable domain, or its host when it has
// none; empty for what isn't a web page.
std::string SiteOf(const GURL& url);

bool OnFor(const PrefService* prefs, std::string_view site);
void SetSiteOff(PrefService* prefs, std::string_view site, bool off);

// For RendererUpdater: |changed| when either pref changes, and what a page's
// process is told.
void AddPrefs(PrefChangeRegistrar* registrar, base::RepeatingClosure changed);
chrome::mojom::PictureNoisePtr NoiseFor(Profile* profile,
                                        content::RenderProcessHost* host);

}  // namespace loafer::recognise

#endif  // CHROME_BROWSER_UI_LOAFER_SHELL_RECOGNISE_H_
