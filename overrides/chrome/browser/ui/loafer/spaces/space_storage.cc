#include "chrome/browser/ui/loafer/spaces/space_storage.h"

#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/browser_window/public/create_browser_window.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/browsing_data_filter_builder.h"
#include "content/public/browser/browsing_data_remover.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/url_constants.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace loafer {

namespace {

SpacesService* SpacesFor(BrowserWindowInterface* window) {
  if (!window || !window->GetProfile() ||
      window->GetProfile()->IsOffTheRecord()) {
    return nullptr;  // a private window's storage is its own already
  }
  return SpacesServiceFactory::GetForProfile(window->GetProfile());
}

// The space profile whose storage |config| is, 0 for the default one, or
// nothing for a storage that isn't a space's.
std::optional<int32_t> SpaceProfileIn(
    const content::StoragePartitionConfig& config) {
  if (config.is_default()) {
    return 0;
  }
  const std::string_view name = config.partition_name();
  int id = 0;
  if (!content::IsLoaferSpaceStorage(config) || !name.starts_with('p') ||
      !base::StringToInt(name.substr(1), &id) || id <= 0) {
    return std::nullopt;
  }
  return id;
}

// A page's source is that page's (LOAF-681): view-source:https://… is the
// web's, and asks the site for it as its page does.
GURL PageItself(const GURL& url) {
  return url.SchemeIs(content::kViewSourceScheme) ? GURL(url.GetContent())
                                                  : url;
}

scoped_refptr<content::SiteInstance> SiteInstanceFor(Profile* profile,
                                                     int32_t space_profile_id,
                                                     const GURL& url) {
  if (space_profile_id <= 0 || !UsesSpaceStorage(url)) {
    return nullptr;
  }
  return content::SiteInstance::CreateForFixedStoragePartition(
      profile, PageItself(url), SpaceStorage(profile, space_profile_id));
}

// A link followed from a page that isn't the web's -- a file, the history --
// which is in the default storage whatever its space, to one that is: a web
// page belongs in its space's storage (LOAF-681). The browser's own
// navigations are seen to in browser_navigator.cc.
class StorageThrottle : public content::NavigationThrottle {
 public:
  explicit StorageThrottle(content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override {
    content::NavigationHandle* handle = navigation_handle();
    content::WebContents* contents = handle->GetWebContents();
    const GURL from = contents->GetLastCommittedURL();
    // A tab on its first, empty page is its opener's to fill (LOAF-493).
    if (!handle->IsRendererInitiated() || !UsesSpaceStorage(handle->GetURL()) ||
        UsesSpaceStorage(from) || from.is_empty() || from.IsAboutBlank()) {
      return PROCEED;
    }
    BrowserWindowInterface* window = SpacesService::WindowOf(contents);
    if (!NeedsOtherStorage(window, contents, handle->GetURL())) {
      return PROCEED;
    }
    content::OpenURLParams open =
        content::OpenURLParams::FromNavigationHandle(handle);
    // The page it came from is in the other storage: only its origin counts.
    // And its frame is the old tab's: in the new one it's the main frame.
    open.source_site_instance = nullptr;
    open.initiator_frame_token.reset();
    open.frame_tree_node_id = content::FrameTreeNodeId();
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(
            [](base::WeakPtr<content::WebContents> old,
               const content::OpenURLParams& open) {
              if (!old) {
                return;
              }
              if (content::WebContents* fresh = SwapForStorage(
                      SpacesService::WindowOf(old.get()), old.get(),
                      open.url)) {
                fresh->GetController().LoadURLWithParams(
                    content::NavigationController::LoadURLParams(open));
              }
            },
            contents->GetWeakPtr(), std::move(open)));
    return CANCEL_AND_IGNORE;
  }

  const char* GetNameForLogging() override { return "LoaferStorageThrottle"; }
};

}  // namespace

content::StoragePartitionConfig SpaceStorage(Profile* profile,
                                             int32_t space_profile_id) {
  if (space_profile_id <= 0) {
    return content::StoragePartitionConfig::CreateDefault(profile);
  }
  return content::StoragePartitionConfig::Create(
      profile, kSpaceStorageDomain,
      base::StrCat({"p", base::NumberToString(space_profile_id)}),
      /*in_memory=*/false);
}

int32_t SpaceProfileOf(content::WebContents* contents) {
  content::RenderFrameHost* frame =
      contents ? contents->GetPrimaryMainFrame() : nullptr;
  content::StoragePartition* partition =
      frame ? frame->GetStoragePartition() : nullptr;
  return partition ? SpaceProfileIn(partition->GetConfig()).value_or(0) : 0;
}

bool UsesSpaceStorage(const GURL& url) {
  return PageItself(url).SchemeIsHTTPOrHTTPS();
}

scoped_refptr<content::SiteInstance> SiteInstanceForNewTab(
    BrowserWindowInterface* window,
    content::WebContents* source,
    const GURL& url) {
  SpacesService* spaces = SpacesFor(window);
  if (!spaces) {
    return nullptr;
  }
  return SiteInstanceFor(window->GetProfile(),
                         spaces->ProfileForNewTab(window, source), url);
}

scoped_refptr<content::SiteInstance> SiteInstanceForRestoredTab(
    Profile* profile,
    const std::map<std::string, std::string>& extra_data,
    const GURL& url) {
  if (!profile || profile->IsOffTheRecord()) {
    return nullptr;
  }
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile);
  auto it = extra_data.find(SpacesService::kSpaceExtraDataKey);
  int space = 0;
  if (!spaces || it == extra_data.end() ||
      !base::StringToInt(it->second, &space)) {
    return nullptr;
  }
  return SiteInstanceFor(profile, spaces->ProfileForSpace(space), url);
}

scoped_refptr<content::SiteInstance> SiteInstanceForReplacing(
    content::WebContents* old) {
  const int32_t id = SpaceProfileOf(old);
  if (id <= 0) {
    return nullptr;
  }
  Profile* profile = Profile::FromBrowserContext(old->GetBrowserContext());
  GURL url = old->GetLastCommittedURL();
  if (!UsesSpaceStorage(url)) {
    url = GURL("https://localhost/");  // any web page: only its storage counts
  }
  return content::SiteInstance::CreateForFixedStoragePartition(
      profile, PageItself(url), SpaceStorage(profile, id));
}

bool NeedsOtherStorage(BrowserWindowInterface* window,
                       content::WebContents* contents,
                       const GURL& url) {
  SpacesService* spaces = SpacesFor(window);
  if (!spaces || !contents || url.is_empty()) {
    return false;
  }
  // The web's pages in the space's storage; the rest in the default.
  const int32_t want = UsesSpaceStorage(url) ? spaces->ProfileForTab(contents) : 0;
  return SpaceProfileOf(contents) != want;
}

content::WebContents* SwapForStorage(BrowserWindowInterface* window,
                                     content::WebContents* contents,
                                     const GURL& url) {
  SpacesService* spaces = SpacesFor(window);
  TabStripModel* strip = window ? window->GetTabStripModel() : nullptr;
  if (!spaces || !strip ||
      strip->GetIndexOfWebContents(contents) == TabStripModel::kNoTab) {
    return nullptr;
  }
  Profile* profile = window->GetProfile();
  scoped_refptr<content::SiteInstance> site =
      SiteInstanceFor(profile, spaces->ProfileForTab(contents), url);
  content::WebContents::CreateParams params(
      profile, site ? site : content::SiteInstance::Create(profile));
  params.initially_hidden =
      contents->GetVisibility() == content::Visibility::HIDDEN;
  std::unique_ptr<content::WebContents> fresh =
      content::WebContents::Create(params);
  content::WebContents* raw = fresh.get();
  // As an unloaded tab's: SpacesService carries the tab's space, pin, name
  // and place over (kReplaced). Its history stays behind -- it was another
  // storage's pages.
  std::unique_ptr<content::WebContents> old =
      strip->DiscardWebContents(contents, std::move(fresh));
  // The navigation that asked for this may still be on |contents|' stack.
  base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE,
                                                             std::move(old));
  return raw;
}

bool AimAtStorage(NavigateParams& params,
                  const content::StoragePartitionConfig& storage,
                  const GURL& site) {
  Profile* profile = params.initiating_profile;
  const std::optional<int32_t> id = SpaceProfileIn(storage);
  if (!profile || profile->IsOffTheRecord() || !id || !UsesSpaceStorage(site)) {
    return true;
  }
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile);
  if (!spaces) {
    return *id == 0;
  }
  auto uses = [&](int32_t space) {
    return spaces->GetSpace(space) && spaces->ProfileForSpace(space) == *id;
  };

  // A window with a space of its own only if it's the one in use.
  BrowserWindowInterface* target = nullptr;
  BrowserWindowInterface* shared = nullptr;
  bool last_used = true;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [&](BrowserWindowInterface* window) {
        if (window->GetProfile() != profile ||
            window->GetType() != BrowserWindowInterface::TYPE_NORMAL) {
          return true;
        }
        const int32_t window_id = window->GetSessionID().id();
        const bool shares = !spaces->HasWindowSpace(window_id);
        if ((shares || last_used) && uses(spaces->GetActiveSpace(window_id))) {
          target = window;
          return false;
        }
        last_used = false;
        if (shares && !shared) {
          shared = window;
        }
        return true;
      });

  if (!target) {
    int32_t space = 0;
    base::TimeTicks used;
    if (shared) {
      for (tabs::TabInterface* tab : spaces->ListedTabs(shared)) {
        content::WebContents* contents = tab->GetContents();
        const int32_t at = spaces->GetTabSpace(contents);
        if (uses(at) &&
            url::IsSameOriginWith(contents->GetLastCommittedURL(), site) &&
            (!space || contents->GetLastActiveTimeTicks() > used)) {
          space = at;
          used = contents->GetLastActiveTimeTicks();
        }
      }
    }
    for (const Space& s : spaces->spaces()) {
      if (space) {
        break;
      }
      if (uses(s.id)) {
        space = s.id;
      }
    }
    if (!space) {
      return false;
    }
    if (!shared && GetBrowserWindowCreationStatusForProfile(*profile) ==
                       BrowserWindowInterface::CreationStatus::kOk) {
      shared = CreateBrowserWindow(
          BrowserWindowCreateParams(profile, /*from_user_gesture=*/true));
      params.window_action = NavigateParams::WindowAction::kShowWindow;
    }
    if (!shared) {
      return false;
    }
    if (spaces->GetActiveSpace(shared->GetSessionID().id()) != space) {
      spaces->SetActiveSpace(shared, space);
    }
    target = shared;
  }
  params.browser = target;
  if (*id > 0) {
    // An installed app's window, which would take the page, is in the
    // default storage.
    params.is_service_worker_open_window = false;
  }
  return true;
}

content::StoragePartitionConfig StorageOfNotification(
    Profile* profile,
    const std::string& notification_id) {
  const std::string name =
      content::LoaferStorageOfNotification(notification_id);
  return name.empty()
             ? content::StoragePartitionConfig::CreateDefault(profile)
             : content::StoragePartitionConfig::Create(
                   profile, kSpaceStorageDomain, name, /*in_memory=*/false);
}

bool NotificationStorageGone(Profile* profile,
                             const std::string& notification_id) {
  const content::StoragePartitionConfig storage =
      StorageOfNotification(profile, notification_id);
  if (storage.is_default()) {
    return false;
  }
  const std::optional<int32_t> id = SpaceProfileIn(storage);
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile);
  return !id || !spaces || !spaces->GetSpaceProfile(*id);
}

void MaybeAddStorageThrottle(content::NavigationThrottleRegistry& registry) {
  content::NavigationHandle& handle = registry.GetNavigationHandle();
  if (!handle.IsInPrimaryMainFrame() ||
      handle.GetWebContents()->GetBrowserContext()->IsOffTheRecord()) {
    return;
  }
  registry.AddThrottle(std::make_unique<StorageThrottle>(registry));
}

void ClearSpaceStorages(Profile* profile,
                        const base::Time& begin,
                        const base::Time& end,
                        uint64_t remove_mask,
                        content::BrowsingDataFilterBuilder* filter,
                        uint64_t origin_type_mask) {
  if (!profile || profile->IsOffTheRecord() || !filter ||
      filter->GetStoragePartitionConfig().has_value()) {
    return;
  }
  // Only what lives in a storage, as Chromium's isolated web apps' clearing.
  const uint64_t mask =
      content::BrowsingDataRemover::DATA_TYPE_ON_STORAGE_PARTITION &
      remove_mask;
  SpacesService* spaces = SpacesServiceFactory::GetForProfile(profile);
  if (!spaces || !mask) {
    return;
  }
  for (const SpaceProfile& p : spaces->space_profiles()) {
    std::unique_ptr<content::BrowsingDataFilterBuilder> one = filter->Copy();
    one->SetStoragePartitionConfig(SpaceStorage(profile, p.id));
    // Queued after the one under way: the remover doesn't nest.
    profile->GetBrowsingDataRemover()->RemoveWithFilter(
        begin, end, mask, origin_type_mask, std::move(one));
  }
}

}  // namespace loafer
