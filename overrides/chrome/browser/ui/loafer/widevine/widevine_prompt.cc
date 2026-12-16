// Copyright 2026 Alec Schoenmaekers
// SPDX-License-Identifier: MPL-2.0
#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"

#include <algorithm>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/command_line.h"
#include "base/functional/callback.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/component_updater/widevine_cdm_component_installer.h"
#include "chrome/browser/lifetime/application_lifetime.h"
#include "chrome/browser/profiles/profile.h"
#include "components/permissions/permission_decision.h"
#include "components/permissions/permission_prompt_decision.h"
#include "components/permissions/permission_request.h"
#include "components/permissions/permission_request_data.h"
#include "components/permissions/permission_request_manager.h"
#include "components/permissions/request_type.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "content/public/browser/document_user_data.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/mojom/loafer/loafer_widevine.mojom.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace loafer {

namespace {

// On request: an installed Widevine unchecked this long is offered a check
// (the Web Store's note uses the same).
constexpr int kStaleDays = 30;

// The old-version prompt: once per browser session.
bool g_stale_asked = false;

// LOAF-168. When protected content won't play and the module was last
// checked this long ago or more, an update may be why: the prompt says so,
// once per browser session. Checked more recently, a failure is more likely
// the site's own.
constexpr int kRefusedDays = 7;
bool g_refused_asked = false;
// A licence asked for and not answered in this long counts as refused: a
// licence server turning an old module down over HTTP never reaches the
// module. --loafer-widevine-licence-timeout-secs shortens it for the tests.
constexpr base::TimeDelta kLicenceTimeout = base::Seconds(20);

enum class Kind {
  kOffer,          // off: download it?
  kStale,          // on request, 30 days unchecked: check?
  kRestart,        // a download landed: restart?
  kNeedsUpdate,    // the installed module no longer fits Loafer (LOAF-168)
  kNotDownloaded,  // on, but the download never finished (LOAF-168)
  kRefused,        // playback failed with a module unchecked for a while
};

using Decided = base::OnceCallback<void(PermissionDecision)>;

// One prompt per page: a page that asks again -- many probe several
// configurations -- isn't asked twice. "Not now" lasts as long as the page.
class PageState : public content::DocumentUserData<PageState> {
 public:
  ~PageState() override = default;
  bool asked = false;

 private:
  explicit PageState(content::RenderFrameHost* frame)
      : DocumentUserData<PageState>(frame) {}
  friend DocumentUserData;
  DOCUMENT_USER_DATA_KEY_DECL();
};
DOCUMENT_USER_DATA_KEY_IMPL(PageState);

// A site's request, as the permission prompt shows it: its buttons' labels
// come from here (PermissionRequest's text hooks). Offer: allow = automatic,
// allow this time = on request, block = never on this site, and not now.
// The others: allow and block only.
class WidevineRequest : public permissions::PermissionRequest {
 public:
  WidevineRequest(Kind kind,
                  const GURL& origin,
                  int days,
                  const std::string& version,
                  Decided decided)
      : PermissionRequest(
            std::make_unique<permissions::PermissionRequestData>(
                permissions::RequestType::kLoaferWidevine,
                /*user_gesture=*/false, origin),
            base::BindRepeating(&WidevineRequest::OnDecided,
                                base::Unretained(this)),
            base::DoNothing(),
            /*uses_automatic_embargo=*/false),
        kind_(kind),
        days_(days),
        version_(base::UTF8ToUTF16(version)),
        decided_(std::move(decided)) {}
  ~WidevineRequest() override = default;

  std::u16string GetMessageTextFragment() const override {
    switch (kind_) {
      case Kind::kOffer:
        return u"Play protected video and music, with Google's Widevine "
               u"module (downloaded from Google)";
      case Kind::kStale:
        return u"Play protected content with Widevine, which hasn't been "
               u"checked for updates in " +
               base::NumberToString16(days_) + u" days";
      case Kind::kRestart:
        return u"Play protected content: Widevine is ready once Loafer "
               u"restarts";
      case Kind::kNeedsUpdate:
        return u"Play protected content: Widevine " + version_ +
               u" no longer works with this version of Loafer";
      case Kind::kNotDownloaded:
        return u"Play protected content: Widevine hasn't finished "
               u"downloading";
      case Kind::kRefused:
        return days_ < 0
                   ? std::u16string(
                         u"Play protected content: it couldn't play, and "
                         u"Widevine has never been checked for updates. An "
                         u"update may fix it")
                   : u"Play protected content: it couldn't play, and "
                     u"Widevine was last checked for updates " +
                         base::NumberToString16(days_) +
                         u" days ago. An update may fix it";
    }
  }
  std::optional<std::u16string> GetAllowAlwaysText() const override {
    switch (kind_) {
      case Kind::kOffer:
        return u"Download, with automatic updates";
      case Kind::kStale:
        return u"Check for updates";
      case Kind::kRestart:
        return u"Restart now";
      case Kind::kNeedsUpdate:
        return u"Update now";
      case Kind::kNotDownloaded:
        return u"Download now";
      case Kind::kRefused:
        return u"Check for updates";
    }
  }
  std::optional<std::u16string> GetAllowOnceText() const override {
    if (kind_ != Kind::kOffer) {
      return std::nullopt;
    }
    return u"Download, update when I ask";
  }
  std::optional<std::u16string> GetBlockText() const override {
    switch (kind_) {
      case Kind::kOffer:
        return u"Never on this site";
      case Kind::kStale:
        return u"Not now";
      case Kind::kRestart:
        return u"Later";
      case Kind::kNeedsUpdate:
      case Kind::kNotDownloaded:
      case Kind::kRefused:
        return u"Not now";
    }
  }
  std::optional<std::u16string> GetDismissText() const override {
    if (kind_ != Kind::kOffer) {
      return std::nullopt;
    }
    return u"Not now";
  }

 private:
  void OnDecided(const permissions::PermissionPromptDecision& decision,
                 const permissions::PermissionRequestData& data) {
    if (decided_) {
      std::move(decided_).Run(decision.overall_decision);
    }
  }

  const Kind kind_;
  const int days_;
  const std::u16string version_;
  Decided decided_;
};

void Ask(content::RenderFrameHost* frame,
         Kind kind,
         int days,
         Decided decided,
         const std::string& version = std::string()) {
  auto* contents = content::WebContents::FromRenderFrameHost(frame);
  auto* manager = contents ? permissions::PermissionRequestManager::FromWebContents(contents)
                           : nullptr;
  if (!manager) {
    return;
  }
  manager->AddRequest(
      frame, std::make_unique<WidevineRequest>(
                 kind, frame->GetLastCommittedOrigin().GetURL(), days,
                 version, std::move(decided)));
}

// A download or an update landed: it takes a restart to load (the CDM loads
// with the zygote, before the sandbox).
void OnChecked(base::WeakPtr<content::WebContents> contents,
               const std::string& result) {
  if (result != "updated" || !contents) {
    return;
  }
  Ask(contents->GetPrimaryMainFrame(), Kind::kRestart, 0,
      base::BindOnce([](PermissionDecision decision) {
        if (decision == PermissionDecision::kAllow) {
          chrome::AttemptRestart();
        }
      }));
}

bool NeverAsks(Profile* profile, const url::Origin& origin) {
  return std::ranges::contains(
      profile->GetPrefs()->GetList(kWidevineNeverAskPref),
      base::Value(origin.Serialize()));
}

void OnOfferDecided(base::WeakPtr<content::WebContents> contents,
                    const url::Origin& origin,
                    PermissionDecision decision) {
  switch (decision) {
    case PermissionDecision::kAllow:
    case PermissionDecision::kAllowThisTime:
      // Automatic, or on request: the same choice as Settings', and the
      // download it starts.
      component_updater::SetLoaferWidevineMode(
          decision == PermissionDecision::kAllow ? 1 : 2);
      component_updater::CheckLoaferWidevineNow(
          base::BindOnce(&OnChecked, contents));
      return;
    case PermissionDecision::kDeny:
      // Never on this site.
      if (contents) {
        Profile* profile =
            Profile::FromBrowserContext(contents->GetBrowserContext());
        if (!NeverAsks(profile, origin)) {
          ScopedListPrefUpdate(profile->GetPrefs(), kWidevineNeverAskPref)
              ->Append(origin.Serialize());
        }
      }
      return;
    case PermissionDecision::kNone:
      // Not now: this page asks no more; the next one may.
      return;
  }
}

// "Check for updates", "Update now", "Download now": a check, and the
// restart prompt when something lands.
void OnStaleDecided(base::WeakPtr<content::WebContents> contents,
                    PermissionDecision decision) {
  if (decision == PermissionDecision::kAllow) {
    component_updater::CheckLoaferWidevineNow(
        base::BindOnce(&OnChecked, contents));
  }
}

void OnWidevineRequested(content::GlobalRenderFrameHostId frame_id,
                         int attempt = 0) {
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id);
  if (!frame || !frame->IsActive()) {
    return;
  }
  const url::Origin origin = frame->GetLastCommittedOrigin();
  if (origin.opaque()) {
    return;
  }
  auto* contents = content::WebContents::FromRenderFrameHost(frame);
  if (!contents) {
    return;
  }
  PageState* page =
      PageState::GetOrCreateForCurrentDocument(frame->GetOutermostMainFrame());
  if (page->asked) {
    return;
  }
  const component_updater::LoaferWidevineState state =
      component_updater::GetLoaferWidevineState();
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());

  // At start-up the module's registration takes a moment, and until it's
  // done no version is known -- which isn't the same as none. A page asking
  // then (a tab restored at start-up) is answered once it's done
  // (LOAF-168), for up to ten seconds.
  if (state.mode != 0 && !state.settled) {
    if (attempt < 20) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&OnWidevineRequested, frame_id, attempt + 1),
          base::Milliseconds(500));
    }
    return;
  }

  if (state.mode == 0) {
    if (NeverAsks(profile, origin)) {
      return;
    }
    page->asked = true;
    Ask(frame, Kind::kOffer, 0,
        base::BindOnce(&OnOfferDecided, contents->GetWeakPtr(), origin));
    return;
  }

  // On, but no module in use and nothing running to fix it (LOAF-168): the
  // installed one no longer fits this Loafer, or the download never
  // finished. This page asks once; the next page that needs it asks again.
  if (state.unusable) {
    page->asked = true;
    Ask(frame,
        state.lost_version.empty() ? Kind::kNotDownloaded : Kind::kNeedsUpdate,
        0, base::BindOnce(&OnStaleDecided, contents->GetWeakPtr()),
        state.lost_version);
    return;
  }

  // On request, installed and in use (no restart pending, no check
  // running), and last checked a month or more ago.
  if (state.mode != 2 || state.version.empty() || state.checking ||
      state.restart_needed || state.last_check.is_null() || g_stale_asked) {
    return;
  }
  const int days = (base::Time::Now() - state.last_check).InDays();
  if (days < kStaleDays) {
    return;
  }
  g_stale_asked = true;
  page->asked = true;
  Ask(frame, Kind::kStale, days,
      base::BindOnce(&OnStaleDecided, contents->GetWeakPtr()));
}

// Protected content wouldn't play in |frame| (LOAF-168): a licence the
// module turned down, or one asked for and never answered. With a module in
// use that was last checked a week ago or more, an update may be why.
void OnPlaybackFailed(content::GlobalRenderFrameHostId frame_id) {
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id);
  if (!frame || !frame->IsActive() || g_refused_asked) {
    return;
  }
  auto* contents = content::WebContents::FromRenderFrameHost(frame);
  const component_updater::LoaferWidevineState state =
      component_updater::GetLoaferWidevineState();
  if (!contents || state.mode == 0 || state.version.empty() ||
      state.checking || state.restart_needed) {
    return;
  }
  const int days = state.last_check.is_null()
                       ? -1
                       : (base::Time::Now() - state.last_check).InDays();
  if (days >= 0 && days < kRefusedDays) {
    return;
  }
  g_refused_asked = true;
  Ask(frame, Kind::kRefused, days,
      base::BindOnce(&OnStaleDecided, contents->GetWeakPtr()));
}

// Whether |key_system| is Widevine's -- or the one the tests stand in with,
// --loafer-widevine-test-key-system (Chromium's built-in Clear Key), since
// the suite never downloads the real module.
bool IsWidevineForPlayback(const std::string& key_system) {
  if (key_system.starts_with("com.widevine.alpha")) {
    return true;
  }
  const std::string test =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          "loafer-widevine-test-key-system");
  return !test.empty() && key_system == test;
}

base::TimeDelta LicenceTimeout() {
  int seconds = 0;
  if (base::StringToInt(
          base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
              "loafer-widevine-licence-timeout-secs"),
          &seconds) &&
      seconds > 0) {
    return base::Seconds(seconds);
  }
  return kLicenceTimeout;
}

// A document's Widevine sessions waiting on a licence: the timer runs from
// the licence request until it's answered, keys are usable or the session
// closes. They go with the document.
class LicenceWaits : public content::DocumentUserData<LicenceWaits> {
 public:
  ~LicenceWaits() override = default;

  void OnEvent(const std::string& session_id, blink::mojom::LoaferEmeEvent event) {
    using blink::mojom::LoaferEmeEvent;
    switch (event) {
      case LoaferEmeEvent::kLicenceRequested: {
        auto& timer = waits_[session_id];
        timer = std::make_unique<base::OneShotTimer>();
        timer->Start(FROM_HERE, LicenceTimeout(),
                     base::BindOnce(&LicenceWaits::OnTimeout,
                                    base::Unretained(this), session_id));
        return;
      }
      case LoaferEmeEvent::kLicenceAnswered:
      case LoaferEmeEvent::kKeysUsable:
      case LoaferEmeEvent::kClosed:
        waits_.erase(session_id);
        return;
      case LoaferEmeEvent::kLicenceRejected:
        waits_.erase(session_id);
        OnPlaybackFailed(render_frame_host().GetGlobalId());
        return;
    }
  }

 private:
  explicit LicenceWaits(content::RenderFrameHost* frame)
      : DocumentUserData<LicenceWaits>(frame) {}
  friend DocumentUserData;
  DOCUMENT_USER_DATA_KEY_DECL();

  void OnTimeout(const std::string& session_id) {
    waits_.erase(session_id);
    OnPlaybackFailed(render_frame_host().GetGlobalId());
  }

  std::map<std::string, std::unique_ptr<base::OneShotTimer>> waits_;
};
DOCUMENT_USER_DATA_KEY_IMPL(LicenceWaits);

class Host : public blink::mojom::LoaferWidevineHost {
 public:
  explicit Host(content::GlobalRenderFrameHostId frame) : frame_(frame) {}
  ~Host() override = default;

  void WidevineRequested() override {
    OnWidevineRequested(frame_);
  }

  void EmeEvent(const std::string& key_system,
                const std::string& session_id,
                blink::mojom::LoaferEmeEvent event) override {
    content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_);
    if (!frame || !frame->IsActive() || !IsWidevineForPlayback(key_system)) {
      return;
    }
    LicenceWaits::GetOrCreateForCurrentDocument(frame)->OnEvent(session_id,
                                                                event);
  }

 private:
  const content::GlobalRenderFrameHostId frame_;
};

}  // namespace

void RegisterWidevinePromptPrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterListPref(kWidevineNeverAskPref);
}

void BindLoaferWidevineHost(
    content::RenderFrameHost* frame,
    mojo::PendingReceiver<blink::mojom::LoaferWidevineHost> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<Host>(frame->GetGlobalId()),
                              std::move(receiver));
}

int CountWidevineNeverAskSites(Profile* profile) {
  return static_cast<int>(
      profile->GetPrefs()->GetList(kWidevineNeverAskPref).size());
}

void ClearWidevineNeverAskSites(Profile* profile) {
  profile->GetPrefs()->ClearPref(kWidevineNeverAskPref);
}

}  // namespace loafer
