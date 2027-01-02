// Copyright 2026 Alec Schoenmaekers
// SPDX-License-Identifier: MPL-2.0
#include "chrome/browser/ui/loafer/extensions/extension_access_prompt.h"

#include <memory>
#include <set>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/strings/utf_string_conversions.h"
#include "base/values.h"
#include "chrome/browser/extensions/tab_helper.h"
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
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/permissions/site_permissions_helper.h"
#include "extensions/browser/permissions_manager.h"
#include "extensions/common/extension.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace loafer {

namespace {

using UserSiteAccess = extensions::PermissionsManager::UserSiteAccess;

// The extensions already asked about on this page: once each, per visit.
class AskedOnPage : public content::DocumentUserData<AskedOnPage> {
 public:
  ~AskedOnPage() override = default;
  std::set<std::string> asked;

 private:
  explicit AskedOnPage(content::RenderFrameHost* frame)
      : DocumentUserData<AskedOnPage>(frame) {}
  friend DocumentUserData;
  DOCUMENT_USER_DATA_KEY_DECL();
};
DOCUMENT_USER_DATA_KEY_IMPL(AskedOnPage);

// Allow on this site: the site for good ("Always on this site"), as the
// panel's Allow; the page reloads if its scripts need it.
void AllowOnSite(base::WeakPtr<content::WebContents> weak,
                 const std::string& extension_id,
                 const url::Origin& asked_for) {
  content::WebContents* contents = weak.get();
  // The site the question named, not one the tab has gone to since
  // (LOAF-680).
  if (!contents || contents->GetPrimaryMainFrame()->GetLastCommittedOrigin() !=
                       asked_for) {
    return;
  }
  Profile* profile =
      Profile::FromBrowserContext(contents->GetBrowserContext());
  const extensions::Extension* extension =
      extensions::ExtensionRegistry::Get(profile)
          ->enabled_extensions()
          .GetByID(extension_id);
  auto* permissions = extensions::PermissionsManager::Get(profile);
  const GURL url = contents->GetLastCommittedURL();
  // UpdateSiteAccess() CHECKs these.
  if (!extension || !permissions || !url.SchemeIsHTTPOrHTTPS() ||
      !permissions->CanAffectExtension(*extension) ||
      !permissions->CanUserSelectSiteAccess(*extension, url,
                                            UserSiteAccess::kOnSite)) {
    return;
  }
  extensions::SitePermissionsHelper(profile).UpdateSiteAccess(
      *extension, contents, UserSiteAccess::kOnSite,
      contents->GetPrimaryMainFrame()->GetLastCommittedOrigin());
  auto* helper = extensions::TabHelper::FromWebContents(contents);
  if (helper && helper->IsReloadRequired()) {
    contents->GetController().Reload(content::ReloadType::NORMAL, false);
  }
}

class ExtensionAccessRequest : public permissions::PermissionRequest {
 public:
  ExtensionAccessRequest(content::WebContents* contents,
                         const extensions::Extension& extension,
                         const GURL& origin)
      : PermissionRequest(
            std::make_unique<permissions::PermissionRequestData>(
                permissions::RequestType::kLoaferExtensionAccess,
                /*user_gesture=*/false, origin),
            base::BindRepeating(&ExtensionAccessRequest::OnDecided,
                                base::Unretained(this)),
            base::DoNothing(),
            /*uses_automatic_embargo=*/false),
        contents_(contents->GetWeakPtr()),
        profile_(Profile::FromBrowserContext(contents->GetBrowserContext())
                     ->GetWeakPtr()),
        extension_id_(extension.id()),
        name_(base::UTF8ToUTF16(extension.name())),
        origin_(url::Origin::Create(origin)) {}
  ~ExtensionAccessRequest() override = default;

  std::u16string GetMessageTextFragment() const override {
    return u"Read and change what you see on this site";
  }
  std::optional<std::pair<std::u16string, size_t>> GetLoaferTitle()
      const override {
    return std::make_pair(name_ + u" wants to run on this site",
                          name_.size());
  }
  std::optional<std::u16string> GetAllowAlwaysText() const override {
    return u"Allow on this site";
  }
  std::optional<std::u16string> GetBlockText() const override {
    return u"Never on this site";
  }
  std::optional<std::u16string> GetDismissText() const override {
    return u"Not now";
  }

 private:
  void OnDecided(const permissions::PermissionPromptDecision& decision,
                 const permissions::PermissionRequestData& data) {
    switch (decision.overall_decision) {
      case PermissionDecision::kAllow:
      case PermissionDecision::kAllowThisTime:
        AllowOnSite(contents_, extension_id_, origin_);
        break;
      case PermissionDecision::kDeny:
        if (Profile* profile = profile_.get()) {
          SetExtensionNeverAsk(profile, extension_id_, origin_.Serialize(),
                               true);
        }
        break;
      case PermissionDecision::kNone:
        break;  // Not now: asks again on the next visit.
    }
  }

  const base::WeakPtr<content::WebContents> contents_;
  const base::WeakPtr<Profile> profile_;
  const std::string extension_id_;
  const std::u16string name_;
  const url::Origin origin_;
};

}  // namespace

void RegisterExtensionAccessPrefs(user_prefs::PrefRegistrySyncable* registry) {
  registry->RegisterDictionaryPref(kExtensionNeverAskPref);
}

bool IsExtensionNeverAsk(Profile* profile,
                         const std::string& extension_id,
                         const url::Origin& origin) {
  const base::ListValue* sites =
      profile->GetPrefs()->GetDict(kExtensionNeverAskPref).FindList(extension_id);
  if (!sites) {
    return false;
  }
  const std::string key = origin.Serialize();
  for (const base::Value& v : *sites) {
    if (v.is_string() && v.GetString() == key) {
      return true;
    }
  }
  return false;
}

void SetExtensionNeverAsk(Profile* profile,
                          const std::string& extension_id,
                          const std::string& origin,
                          bool never) {
  ScopedDictPrefUpdate update(profile->GetPrefs(), kExtensionNeverAskPref);
  base::ListValue* sites = update->EnsureList(extension_id);
  sites->EraseIf(
      [&](const base::Value& v) { return v.is_string() && v.GetString() == origin; });
  if (never) {
    sites->Append(origin);
  }
  if (sites->empty()) {
    update->Remove(extension_id);
  }
}

std::map<std::string, std::vector<std::string>> ExtensionNeverAskSites(
    Profile* profile) {
  std::map<std::string, std::vector<std::string>> out;
  for (const auto [id, list] :
       profile->GetPrefs()->GetDict(kExtensionNeverAskPref)) {
    if (!list.is_list()) {
      continue;
    }
    for (const base::Value& v : list.GetList()) {
      if (v.is_string()) {
        out[id].push_back(v.GetString());
      }
    }
  }
  return out;
}

void MaybeAskExtensionAccess(content::WebContents* contents,
                             const extensions::Extension& extension) {
  if (!contents) {
    return;
  }
  content::RenderFrameHost* frame = contents->GetPrimaryMainFrame();
  const url::Origin origin = frame->GetLastCommittedOrigin();
  const GURL url = contents->GetLastCommittedURL();
  Profile* profile =
      Profile::FromBrowserContext(contents->GetBrowserContext());
  if (!url.SchemeIsHTTPOrHTTPS() || origin.opaque() ||
      IsExtensionNeverAsk(profile, extension.id(), origin)) {
    return;
  }
  AskedOnPage* page = AskedOnPage::GetOrCreateForCurrentDocument(frame);
  if (!page->asked.insert(extension.id()).second) {
    return;
  }
  auto* manager = permissions::PermissionRequestManager::FromWebContents(contents);
  if (!manager) {
    return;
  }
  manager->AddRequest(frame, std::make_unique<ExtensionAccessRequest>(
                                 contents, extension, origin.GetURL()));
}

}  // namespace loafer
