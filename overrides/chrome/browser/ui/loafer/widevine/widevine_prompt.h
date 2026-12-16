// Copyright 2026 Alec Schoenmaekers
// SPDX-License-Identifier: MPL-2.0
// Widevine's prompts (LOAF-8, phases 2 and 3). A page asking for Widevine
// (blink.mojom.LoaferWidevineHost, sent from requestMediaKeySystemAccess)
// may get one prompt under the search bar, as a site's permission request:
//   - off: download it -- with automatic updates, or updating when asked --
//     not now (asks again on the next page that needs it), or never on this
//     site;
//   - on request, installed, and unchecked for 30 days: check for updates;
//   - once a download or an update from either lands: restart to use it.
// One prompt per page at most, and the old-version one once per session.
// Settings > Privacy and security stays the place for the choice itself.

#ifndef CHROME_BROWSER_UI_LOAFER_WIDEVINE_WIDEVINE_PROMPT_H_
#define CHROME_BROWSER_UI_LOAFER_WIDEVINE_WIDEVINE_PROMPT_H_

#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/loafer/loafer_widevine.mojom-forward.h"

class Profile;

namespace content {
class RenderFrameHost;
}

namespace user_prefs {
class PrefRegistrySyncable;
}

namespace loafer {

// Profile: the origins that chose "Never on this site".
inline constexpr char kWidevineNeverAskPref[] =
    "loafer.widevine.never_ask_sites";

void RegisterWidevinePromptPrefs(user_prefs::PrefRegistrySyncable* registry);

// chrome_browser_interface_binders.cc, for every frame.
void BindLoaferWidevineHost(
    content::RenderFrameHost* frame,
    mojo::PendingReceiver<blink::mojom::LoaferWidevineHost> receiver);

// Settings: how many sites won't ask, and asking again everywhere.
int CountWidevineNeverAskSites(Profile* profile);
void ClearWidevineNeverAskSites(Profile* profile);

}  // namespace loafer

#endif  // CHROME_BROWSER_UI_LOAFER_WIDEVINE_WIDEVINE_PROMPT_H_
