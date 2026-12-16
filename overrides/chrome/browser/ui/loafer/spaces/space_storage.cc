#include "chrome/browser/ui/loafer/spaces/space_storage.h"

#include <string>
#include <string_view>
#include <utility>

#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/browsing_data_filter_builder.h"
#include "content/public/browser/browsing_data_remover.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"

namespace loafer {

namespace {

SpacesService* SpacesFor(BrowserWindowInterface* window) {
  if (!window || !window->GetProfile() ||
      window->GetProfile()->IsOffTheRecord()) {
    return nullptr;  // a private window's storage is its own already
  }
  return SpacesServiceFactory::GetForProfile(window->GetProfile());
}

scoped_refptr<content::SiteInstance> SiteInstanceFor(Profile* profile,
                                                     int32_t space_profile_id,
                                                     const GURL& url) {
  if (space_profile_id <= 0 || !UsesSpaceStorage(url)) {
    return nullptr;
  }
  return content::SiteInstance::CreateForFixedStoragePartition(
      profile, url, SpaceStorage(profile, space_profile_id));
}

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
  if (!partition) {
    return 0;
  }
  const content::StoragePartitionConfig& config = partition->GetConfig();
  if (config.partition_domain() != kSpaceStorageDomain) {
    return 0;
  }
  std::string_view name = config.partition_name();
  int id = 0;
  if (!name.starts_with('p') || !base::StringToInt(name.substr(1), &id)) {
    return 0;
  }
  return id;
}

bool UsesSpaceStorage(const GURL& url) {
  return url.SchemeIsHTTPOrHTTPS();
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
      profile, url, SpaceStorage(profile, id));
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
